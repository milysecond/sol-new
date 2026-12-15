/**
 * GET /api/amm-demo/pool?mint=<mint or pool address>
 * Live reserves for the playground. DexScreener supplies the pair (deepest
 * liquidity, or the pool address itself). Jupiter's token search supplies
 * the total supply. No API keys; nothing here is a trade.
 */
import { NextRequest, NextResponse } from "next/server";
import { isMintAddress } from "@/lib/pool/damm";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { TtlCache } from "@/lib/ttl-cache";
import {
  buildLivePool,
  liveErrorMessage,
  pairsFromPairEndpoint,
  pairsFromTokenEndpoint,
  pickPair,
  type DexPair,
  type JupiterToken,
  type LivePool,
} from "@/lib/amm-demo-live";

const DEX_TOKENS = "https://api.dexscreener.com/tokens/v1/solana";
const DEX_PAIRS = "https://api.dexscreener.com/latest/dex/pairs/solana";
const JUP_SEARCH = "https://lite-api.jup.ag/tokens/v2/search";

const cache = new TtlCache<LivePool>(30_000);

export const dynamic = "force-dynamic";

class LookupError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function getJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function loadPairs(address: string): Promise<{ pairs: DexPair[]; reached: boolean }> {
  const [tokens, pair] = await Promise.all([
    getJson(`${DEX_TOKENS}/${address}`),
    getJson(`${DEX_PAIRS}/${address}`),
  ]);
  const pairs = [...pairsFromTokenEndpoint(tokens), ...pairsFromPairEndpoint(pair)];
  const seen = new Set<string>();
  const unique = pairs.filter((p) => {
    if (!p.pairAddress || seen.has(p.pairAddress)) return false;
    seen.add(p.pairAddress);
    return true;
  });
  return { pairs: unique, reached: tokens !== null || pair !== null };
}

async function loadJupiter(mints: string[]): Promise<JupiterToken[]> {
  const query = mints.filter(Boolean).join(",");
  if (!query) return [];
  const data = await getJson(`${JUP_SEARCH}?query=${encodeURIComponent(query)}`);
  return Array.isArray(data) ? (data as JupiterToken[]) : [];
}

async function lookup(address: string): Promise<LivePool> {
  const { pairs, reached } = await loadPairs(address);
  const picked = pickPair(pairs, address);
  if (!picked) {
    throw new LookupError(
      reached ? "No liquidity pool found for that address." : "Couldn't reach the pool data. Try again in a moment.",
      reached ? 404 : 503,
    );
  }
  const jup = await loadJupiter([picked.baseToken?.address || "", picked.quoteToken?.address || ""]);
  const built = buildLivePool([picked], jup, address);
  if (!built.ok) throw new LookupError(liveErrorMessage(built.reason), 404);
  return built.pool;
}

export async function GET(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  const limited = await enforceRateLimits([
    { key: `amm-demo:pool:ip:${ip}`, limit: 30, windowSec: 60 },
    { key: `amm-demo:pool:ip:${ip}`, limit: 300, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const address = req.nextUrl.searchParams.get("mint")?.trim() || "";
  if (!isMintAddress(address)) {
    return NextResponse.json({ ok: false, error: "That doesn't look like a Solana address." }, { status: 400 });
  }

  try {
    const pool = await cache.get(address, () => lookup(address));
    return NextResponse.json(
      { ok: true, ...pool },
      { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } },
    );
  } catch (e) {
    if (e instanceof LookupError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    }
    return NextResponse.json(
      { ok: false, error: "Couldn't reach the pool data. Try again in a moment." },
      { status: 503 },
    );
  }
}
