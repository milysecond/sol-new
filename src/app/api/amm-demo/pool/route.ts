/**
 * GET /api/amm-demo/pool?mint=<mint or pool address>
 * Live reserves for the playground. DexScreener first, then GeckoTerminal.
 * Jupiter tokens v2 (and price v3 if v2 is down) supplies the total supply.
 * Successes are cached for 60s. Failures are never cached.
 */
import { NextRequest, NextResponse } from "next/server";
import { isMintAddress } from "@/lib/pool/damm";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import {
  buildLivePool,
  helpfulUpstreamError,
  liveErrorMessage,
  pairsFromGecko,
  pairsFromPairEndpoint,
  pairsFromTokenEndpoint,
  pickPair,
  shouldRetryStatus,
  type DexPair,
  type JupiterToken,
  type LivePool,
} from "@/lib/amm-demo-live";

const DEX_V1 = "https://api.dexscreener.com/tokens/v1/solana";
const DEX_LATEST = "https://api.dexscreener.com/latest/dex/tokens";
const DEX_PAIRS = "https://api.dexscreener.com/latest/dex/pairs/solana";
const GECKO_TOKEN = "https://api.geckoterminal.com/api/v2/networks/solana/tokens";
const GECKO_POOL = "https://api.geckoterminal.com/api/v2/networks/solana/pools";
const JUP_SEARCH = "https://lite-api.jup.ag/tokens/v2/search";
const JUP_PRICE_V2 = "https://lite-api.jup.ag/price/v2";
const JUP_PRICE_V3 = "https://lite-api.jup.ag/price/v3";

const TIMEOUT_MS = 5_000;
const ATTEMPTS = 3;
const CACHE_SECONDS = 60;

export const dynamic = "force-dynamic";

type UpstreamStatus = number | "timeout" | "error";
type UpstreamLog = { source: string; status: UpstreamStatus };

class LookupError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function sourceName(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return "upstream";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Two retries with backoff. 404 and other client errors are not retried. */
async function fetchTry(url: string): Promise<{ json: unknown | null; log: UpstreamLog[] }> {
  const source = sourceName(url);
  const log: UpstreamLog[] = [];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      log.push({ source, status: res.status });
      if (res.ok) return { json: await res.json(), log };
      if (!shouldRetryStatus(res.status)) return { json: null, log };
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      log.push({ source, status: timeout ? "timeout" : "error" });
    }
    if (attempt < ATTEMPTS - 1) await sleep(400 * (attempt + 1));
  }
  return { json: null, log };
}

type EdgeCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};

function edgeCache(): EdgeCache | null {
  const cachesApi = (globalThis as { caches?: { default?: EdgeCache } }).caches;
  return cachesApi?.default ?? null;
}

function cacheRequest(address: string): Request {
  return new Request(`https://sol.new/api/amm-demo/pool?mint=${encodeURIComponent(address)}`);
}

/** In-process success cache for `next dev`, where the Cache API is missing. */
const memory = new Map<string, { at: number; pool: LivePool }>();

async function readCached(address: string): Promise<LivePool | null> {
  const edge = edgeCache();
  if (edge) {
    try {
      const hit = await edge.match(cacheRequest(address));
      if (!hit?.ok) return null;
      const body = (await hit.json()) as { ok?: boolean } & LivePool;
      if (body?.ok && body.mint) return body;
    } catch {
      return null;
    }
    return null;
  }
  const hit = memory.get(address);
  if (!hit || Date.now() - hit.at > CACHE_SECONDS * 1000) return null;
  return hit.pool;
}

async function writeCached(address: string, pool: LivePool): Promise<void> {
  const edge = edgeCache();
  if (edge) {
    try {
      await edge.put(
        cacheRequest(address),
        new Response(JSON.stringify({ ok: true, ...pool }), {
          status: 200,
          headers: { "Cache-Control": `public, max-age=${CACHE_SECONDS}` },
        }),
      );
    } catch (e) {
      console.warn("[amm-demo] cache put failed", e instanceof Error ? e.name : "error");
    }
    return;
  }
  memory.set(address, { at: Date.now(), pool });
}

function pushPairs(into: DexPair[], more: DexPair[]) {
  const seen = new Set(into.map((p) => p.pairAddress).filter(Boolean));
  for (const p of more) {
    if (!p.pairAddress || seen.has(p.pairAddress)) continue;
    seen.add(p.pairAddress);
    into.push(p);
  }
}

async function loadPairs(address: string, log: UpstreamLog[]): Promise<{ pairs: DexPair[]; reached: boolean }> {
  const pairs: DexPair[] = [];
  let reached = false;

  const [v1, pairEp] = await Promise.all([fetchTry(`${DEX_V1}/${address}`), fetchTry(`${DEX_PAIRS}/${address}`)]);
  log.push(...v1.log, ...pairEp.log);
  if (v1.json) {
    reached = true;
    pushPairs(pairs, pairsFromTokenEndpoint(v1.json));
  }
  if (pairEp.json) {
    reached = true;
    pushPairs(pairs, pairsFromPairEndpoint(pairEp.json));
  }
  if (pickPair(pairs, address)) return { pairs, reached };

  const latest = await fetchTry(`${DEX_LATEST}/${address}`);
  log.push(...latest.log);
  if (latest.json) {
    reached = true;
    pushPairs(pairs, pairsFromPairEndpoint(latest.json));
  }
  if (pickPair(pairs, address)) return { pairs, reached };

  const gecko = await fetchTry(`${GECKO_TOKEN}/${address}/pools?page=1`);
  log.push(...gecko.log);
  if (gecko.json) {
    reached = true;
    pushPairs(pairs, pairsFromGecko(gecko.json));
  }
  if (pickPair(pairs, address)) return { pairs, reached };

  const geckoPool = await fetchTry(`${GECKO_POOL}/${address}`);
  log.push(...geckoPool.log);
  if (geckoPool.json) {
    reached = true;
    pushPairs(pairs, pairsFromGecko(geckoPool.json));
  }
  return { pairs, reached };
}

function mergePrice(rows: JupiterToken[], data: unknown) {
  if (!data || typeof data !== "object") return;
  for (const [id, row] of Object.entries(data as Record<string, { usdPrice?: number } | undefined>)) {
    const px = row?.usdPrice;
    if (typeof px !== "number" || !(px > 0)) continue;
    const existing = rows.find((r) => r.id === id);
    if (existing) {
      if (existing.usdPrice == null) existing.usdPrice = px;
    } else {
      rows.push({ id, usdPrice: px });
    }
  }
}

async function loadJupiter(mints: string[], log: UpstreamLog[]): Promise<JupiterToken[]> {
  const query = mints.filter(Boolean).join(",");
  if (!query) return [];
  const search = await fetchTry(`${JUP_SEARCH}?query=${encodeURIComponent(query)}`);
  log.push(...search.log);
  const rows = Array.isArray(search.json) ? (search.json as JupiterToken[]) : [];

  const v2 = await fetchTry(`${JUP_PRICE_V2}?ids=${encodeURIComponent(query)}`);
  log.push(...v2.log);
  if (v2.json && typeof v2.json === "object" && v2.json !== null && "data" in (v2.json as object)) {
    mergePrice(rows, (v2.json as { data?: unknown }).data);
  } else {
    mergePrice(rows, v2.json);
  }
  if (!rows.some((r) => typeof r.usdPrice === "number" && r.usdPrice > 0)) {
    const v3 = await fetchTry(`${JUP_PRICE_V3}?ids=${encodeURIComponent(query)}`);
    log.push(...v3.log);
    mergePrice(rows, v3.json);
  }
  return rows;
}

async function lookup(address: string): Promise<LivePool> {
  const log: UpstreamLog[] = [];
  const { pairs, reached } = await loadPairs(address, log);
  const picked = pickPair(pairs, address);
  console.info("[amm-demo] upstream", JSON.stringify({ address, log }));
  if (!picked) {
    throw new LookupError(
      reached ? "No liquidity pool found for that address. Check the mint, or paste the pool address." : helpfulUpstreamError(log.map((l) => l.status)),
      reached ? 404 : 503,
    );
  }
  const jup = await loadJupiter([picked.baseToken?.address || "", picked.quoteToken?.address || ""], log);
  console.info("[amm-demo] upstream", JSON.stringify({ address, log }));
  const built = buildLivePool([picked], jup, address);
  if (!built.ok) throw new LookupError(liveErrorMessage(built.reason), 404);
  return built.pool;
}

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("mint")?.trim() || "";
  if (!isMintAddress(address)) {
    return NextResponse.json({ ok: false, error: "That doesn't look like a Solana address." }, { status: 400 });
  }

  const cached = await readCached(address);
  if (cached) {
    return NextResponse.json(
      { ok: true, ...cached },
      { headers: { "Cache-Control": `public, max-age=${CACHE_SECONDS}` } },
    );
  }

  const ip = clientIpFrom(req.headers);
  const limited = await enforceRateLimits([
    { key: `amm-demo:pool:ip:${ip}`, limit: 30, windowSec: 60 },
    { key: `amm-demo:pool:ip:${ip}`, limit: 300, windowSec: 3600 },
  ]);
  if (limited) return limited;

  try {
    const pool = await lookup(address);
    await writeCached(address, pool);
    return NextResponse.json(
      { ok: true, ...pool },
      { headers: { "Cache-Control": `public, max-age=${CACHE_SECONDS}` } },
    );
  } catch (e) {
    if (e instanceof LookupError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    }
    console.warn("[amm-demo] lookup failed", e instanceof Error ? e.name : "error");
    return NextResponse.json(
      { ok: false, error: "We couldn't read that pool just now. Try again in a moment. Nothing was traded." },
      { status: 503 },
    );
  }
}
