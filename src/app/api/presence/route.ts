import { NextResponse } from "next/server";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";
import { isLikelyBotUserAgent, isValidSessionId, normalizeCity, normalizeCountry } from "@/lib/presence";
import {
  presencePublicId,
  presenceSnapshot,
  prunePresence,
  removePresence,
  touchPresence,
} from "@/lib/presence-db";
import {
  resolveVisitorId,
  visitorStatsForHeartbeat,
  visitorStatsForRead,
} from "@/lib/visitor-stats-db";
import type { PresenceSnapshot } from "@/lib/presence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

type CfGeo = { country?: unknown; city?: unknown };

/** Cloudflare geo for this request: getCloudflareContext().cf first, then edge headers. */
async function geoForRequest(req: Request): Promise<{ country: string; city: string }> {
  let cf: CfGeo | undefined;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    cf = (getCloudflareContext() as { cf?: CfGeo }).cf;
  } catch {
    /* not running on Cloudflare (local dev / tests) */
  }
  const h = req.headers;
  const country =
    normalizeCountry(cf?.country) ||
    normalizeCountry(h.get("cf-ipcountry")) ||
    normalizeCountry(h.get("x-vercel-ip-country"));
  const city =
    normalizeCity(cf?.city) ||
    normalizeCity(h.get("cf-ipcity")) ||
    normalizeCity(h.get("x-vercel-ip-city"));
  return { country, city };
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text();
    if (!text || text.length > 1024) return null;
    const j = JSON.parse(text);
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function snapshotError() {
  return NextResponse.json(
    { count: 0, locations: [], arrivals: [], error: "unavailable" },
    { status: 503, headers: NO_STORE },
  );
}

/** Attach visitor counters; never fails the presence response. */
async function withVisitors(
  snap: PresenceSnapshot,
  record: { visitorId: unknown; headers: Headers } | null,
  now = Date.now(),
): Promise<PresenceSnapshot> {
  const visitors = record
    ? await visitorStatsForHeartbeat(resolveVisitorId(record.visitorId, record.headers, now), snap.count, now)
    : await visitorStatsForRead(snap.count, now);
  return visitors ? { ...snap, visitors } : snap;
}

/** GET — read-only snapshot of who is on sol.new now (does not count a visit). */
export async function GET() {
  try {
    const snap = await withVisitors(await presenceSnapshot(), null);
    return NextResponse.json(snap, { headers: NO_STORE });
  } catch {
    return snapshotError();
  }
}

/**
 * POST { sessionId, visitorId? } — heartbeat (upsert + prune + snapshot).
 * POST { sessionId, leave: true } — tab closed (sendBeacon), remove immediately.
 */
export async function POST(req: Request) {
  const body = await readBody(req);
  const sessionId = body?.sessionId;
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "invalid sessionId" }, { status: 400, headers: NO_STORE });
  }
  const leave = body?.leave === true;
  try {
    if (leave) {
      await removePresence(sessionId);
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }
    // Generous: a visible tab beats every 15s (≈4/min). Hashed IP keys only.
    const limited = await enforceRateLimits([ipRule(req.headers, "presence", 120, 60)]);
    if (limited) {
      const snap = await presenceSnapshot().catch(() => null);
      return snap
        ? NextResponse.json(await withVisitors(snap, null), { headers: NO_STORE })
        : limited;
    }
    const now = Date.now();
    const { country, city } = await geoForRequest(req);
    await touchPresence(sessionId, country, city, now, isLikelyBotUserAgent(req.headers.get("user-agent")));
    await prunePresence(now).catch(() => {});
    const snap = await presenceSnapshot(now);
    // Persistent anonymous visitor id from localStorage; falls back to a daily IP+UA hash.
    const full = await withVisitors(snap, { visitorId: body?.visitorId, headers: req.headers }, now);
    return NextResponse.json({ ...full, you: presencePublicId(sessionId) }, { headers: NO_STORE });
  } catch {
    return snapshotError();
  }
}

/** DELETE { sessionId } — same as leave. */
export async function DELETE(req: Request) {
  const body = await readBody(req);
  const sessionId = body?.sessionId ?? new URL(req.url).searchParams.get("sessionId");
  if (!isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "invalid sessionId" }, { status: 400, headers: NO_STORE });
  }
  try {
    await removePresence(sessionId);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  }
}
