/**
 * GET /api/create/vanity → available vanity categories (label + count only).
 * Individual addresses are never listed: the user picks a style and the server
 * claims the next address in it at build time. Styles ending in popular project
 * names (pump, bonk, …) are never offered.
 *
 * Speed: served from the Cloudflare edge cache (fresh 15s, stale-while-revalidate
 * up to 60s more), then a 20s in-isolate cache, then two batched count queries.
 * Stale-reservation cleanup runs in the background (throttled), never blocking.
 */
import { NextRequest, NextResponse } from "next/server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { listCategories, scheduleVanityReconcile } from "@/lib/create-token/vanity";
import { TtlCache } from "@/lib/ttl-cache";

/** 20s in-isolate cache: the style list changes slowly (audit M-8). */
const categoriesCache = new TtlCache<Awaited<ReturnType<typeof listCategories>>>(20_000, 1);

const VANITY_EDGE_FRESH_MS = 15_000;
const VANITY_EDGE_SWR_MS = 60_000;
const EDGE_CACHE_CONTROL = "public, s-maxage=15, stale-while-revalidate=60";
const STORED_AT = "x-solnew-cached-at";
/** Fixed key so query-string junk can't fragment the edge cache. */
const EDGE_KEY = "https://sol.new/api/create/vanity?edge=v1";

export const dynamic = "force-dynamic";

type WaitUntilCtx = { waitUntil?: (p: Promise<unknown>) => void };

async function cf(): Promise<{ ctx: WaitUntilCtx | null; cache: Cache | null }> {
  let ctx: WaitUntilCtx | null = null;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    ctx = ((getCloudflareContext() as { ctx?: WaitUntilCtx }).ctx ?? null) as WaitUntilCtx | null;
  } catch {
    /* not on Cloudflare */
  }
  let cache: Cache | null = null;
  try {
    const c = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
    cache = c?.default ?? null;
  } catch {
    cache = null;
  }
  return { ctx, cache };
}

function background(ctx: WaitUntilCtx | null, p: Promise<unknown> | null) {
  if (!p) return;
  if (ctx?.waitUntil) {
    try {
      ctx.waitUntil(p);
      return;
    } catch {
      /* fall through */
    }
  }
  void p.catch(() => {});
}

async function buildBody(): Promise<string> {
  const categories = await categoriesCache.get("all", () => listCategories());
  return JSON.stringify({ ok: true, categories, available: categories.reduce((n, c) => n + c.available, 0) });
}

function jsonResponse(body: string, edge: "HIT" | "STALE" | "MISS" | "BYPASS"): NextResponse {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": EDGE_CACHE_CONTROL,
      "X-Edge-Cache": edge,
    },
  });
}

async function refreshEdge(cache: Cache): Promise<void> {
  const body = await buildBody();
  await cache.put(
    new Request(EDGE_KEY),
    new Response(body, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, s-maxage=75",
        [STORED_AT]: String(Date.now()),
      },
    }),
  );
}

export async function GET(req: NextRequest) {
  const { ctx, cache } = await cf();

  // 1) Edge cache first: no DB round trips at all on a hit.
  if (cache) {
    try {
      const hit = await cache.match(new Request(EDGE_KEY));
      if (hit) {
        const storedAt = Number(hit.headers.get(STORED_AT) || 0);
        const age = Date.now() - storedAt;
        const body = await hit.text();
        if (storedAt > 0 && age < VANITY_EDGE_FRESH_MS) return jsonResponse(body, "HIT");
        if (storedAt > 0 && age < VANITY_EDGE_FRESH_MS + VANITY_EDGE_SWR_MS) {
          background(ctx, refreshEdge(cache).catch(() => {}));
          background(ctx, scheduleVanityReconcile());
          return jsonResponse(body, "STALE");
        }
      }
    } catch {
      /* cache unavailable; fall through */
    }
  }

  // 2) Miss: rate limit (Turso write) in parallel with loading the list.
  const ip = clientIpFrom(req.headers);
  const limitedP = hitRateLimits([{ key: `create:vanity:ip:${ip}`, limit: 90, windowSec: 600 }]).catch(() => null);
  background(ctx, scheduleVanityReconcile());
  try {
    const [over, body] = await Promise.all([limitedP, buildBody()]);
    if (over) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    if (cache) {
      background(
        ctx,
        cache
          .put(
            new Request(EDGE_KEY),
            new Response(body, {
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": "public, s-maxage=75",
                [STORED_AT]: String(Date.now()),
              },
            }),
          )
          .catch(() => {}),
      );
    }
    return jsonResponse(body, cache ? "MISS" : "BYPASS");
  } catch {
    return NextResponse.json({ ok: false, error: "Could not load address styles" }, { status: 503 });
  }
}
