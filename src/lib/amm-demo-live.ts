/**
 * Turn a DexScreener pair plus a Jupiter token row into the numbers the
 * playground can drop into the jar. Pure: the route does the fetching.
 *
 * x and y are liquidity.base / liquidity.quote (token amounts, not dollars).
 * The deepest-liquidity pair wins unless the address is the pool itself.
 */

/** Same mints as src/lib/pool/damm.ts. Duplicated so this file stays free of web3. */
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MONEY = new Set([WSOL, USDC, USDT]);

export type DexPair = {
  dexId?: string;
  url?: string;
  pairAddress?: string;
  labels?: string[];
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceNative?: string | number;
  priceUsd?: string | number;
  liquidity?: { usd?: number; base?: number; quote?: number };
  fdv?: number | null;
  marketCap?: number | null;
};

export type JupiterToken = {
  id?: string;
  totalSupply?: number | null;
  circSupply?: number | null;
  usdPrice?: number | null;
};

export type LivePool = {
  mint: string;
  symbol: string;
  name: string | null;
  pool: string;
  dex: string;
  labels: string[];
  constantProduct: boolean;
  quoteSymbol: string;
  quoteMint: string;
  /** Dollars for one unit of the quote token. */
  quoteUsd: number;
  supply: number;
  tokensInPool: number;
  quoteInPool: number;
  priceUsd: number;
  marketCapUsd: number;
  url: string;
};

export type LiveBuild =
  | { ok: true; pool: LivePool }
  | { ok: false; reason: "no-pool" | "no-reserves" | "no-supply" | "no-price" };

/** CLMM / DLMM / Whirlpool reserves are not a single x × y = k curve. */
export function isConstantProduct(dexId: string, labels: string[]): boolean {
  const blob = `${dexId} ${labels.join(" ")}`.toLowerCase();
  if (/clmm|dlmm|whirlpool|concentrated/.test(blob)) return false;
  const id = dexId.toLowerCase();
  if (id === "orca" || id === "pumpfun") return false;
  return true;
}

function pos(n: unknown): number | null {
  const v = typeof n === "number" ? n : typeof n === "string" && n.trim() !== "" ? Number(n) : NaN;
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Exact pool address wins. Otherwise the deepest pair, preferring the mint as the base token. */
export function pickPair(pairs: DexPair[], queried: string): DexPair | null {
  const exact = pairs.find((p) => p.pairAddress === queried);
  if (exact) return exact;
  const usable = pairs.filter((p) => {
    const usd = p.liquidity?.usd ?? 0;
    const base = p.liquidity?.base ?? 0;
    const quote = p.liquidity?.quote ?? 0;
    return usd > 0 || (base > 0 && quote > 0);
  });
  if (!usable.length) return null;
  const asBase = usable.filter((p) => p.baseToken?.address === queried);
  const pool = asBase.length ? asBase : usable;
  return pool.reduce((best, p) => ((p.liquidity?.usd ?? 0) > (best.liquidity?.usd ?? 0) ? p : best));
}

function shouldFlip(pair: DexPair, queried: string): boolean {
  const base = pair.baseToken?.address;
  const quote = pair.quoteToken?.address;
  if (queried === quote && queried !== base) return true;
  if (queried === base) return false;
  const baseMoney = !!base && MONEY.has(base);
  const quoteMoney = !!quote && MONEY.has(quote);
  return baseMoney && !quoteMoney;
}

export function buildLivePool(pairs: DexPair[], jup: JupiterToken[], queried: string): LiveBuild {
  const pair = pickPair(pairs, queried);
  if (!pair?.pairAddress || !pair.baseToken?.address || !pair.quoteToken?.address) {
    return { ok: false, reason: "no-pool" };
  }
  const flip = shouldFlip(pair, queried);
  const token = flip ? pair.quoteToken : pair.baseToken;
  const quote = flip ? pair.baseToken : pair.quoteToken;
  const x = flip ? pair.liquidity?.quote : pair.liquidity?.base;
  const y = flip ? pair.liquidity?.base : pair.liquidity?.quote;
  if (!token.address || !quote.address || !quote.symbol) return { ok: false, reason: "no-pool" };
  if (!(typeof x === "number" && x > 0 && typeof y === "number" && y > 0)) {
    return { ok: false, reason: "no-reserves" };
  }

  const priceUsd = pos(pair.priceUsd);
  const priceNative = pos(pair.priceNative);
  const quoteRow = jup.find((t) => t.id === quote.address);
  let quoteUsd: number | null = null;
  if (!flip && priceUsd && priceNative) quoteUsd = priceUsd / priceNative;
  else if (flip && priceUsd) quoteUsd = priceUsd;
  if (quoteUsd == null || !Number.isFinite(quoteUsd) || quoteUsd <= 0) {
    quoteUsd = pos(quoteRow?.usdPrice);
  }
  if ((quoteUsd == null || quoteUsd <= 0) && (quote.address === USDC || quote.address === USDT)) {
    quoteUsd = 1;
  }
  if (quoteUsd == null || quoteUsd <= 0) return { ok: false, reason: "no-price" };
  quoteUsd = Number(quoteUsd.toPrecision(6));

  const tokenRow = jup.find((t) => t.id === token.address);
  let supply = pos(tokenRow?.totalSupply) ?? pos(tokenRow?.circSupply);
  if (supply == null && !flip && priceUsd) {
    const fdv = pos(pair.fdv) ?? pos(pair.marketCap);
    if (fdv) supply = fdv / priceUsd;
  }
  if (supply == null) return { ok: false, reason: "no-supply" };

  const tokenPrice = (y / x) * quoteUsd;
  const labels = Array.isArray(pair.labels) ? pair.labels.filter((s): s is string => typeof s === "string" && s.length > 0) : [];
  const dex = pair.dexId || "pool";
  const url =
    typeof pair.url === "string" && pair.url.startsWith("https://dexscreener.com/")
      ? pair.url
      : `https://dexscreener.com/solana/${pair.pairAddress}`;

  return {
    ok: true,
    pool: {
      mint: token.address,
      symbol: token.symbol || "token",
      name: token.name || null,
      pool: pair.pairAddress,
      dex,
      labels,
      constantProduct: isConstantProduct(dex, labels),
      quoteSymbol: quote.symbol,
      quoteMint: quote.address,
      quoteUsd,
      supply,
      tokensInPool: x,
      quoteInPool: y,
      priceUsd: tokenPrice,
      marketCapUsd: tokenPrice * supply,
      url,
    },
  };
}

export function pairsFromTokenEndpoint(data: unknown): DexPair[] {
  return Array.isArray(data) ? (data as DexPair[]) : [];
}

export function pairsFromPairEndpoint(data: unknown): DexPair[] {
  if (!data || typeof data !== "object") return [];
  const body = data as { pairs?: unknown; pair?: DexPair };
  const list = Array.isArray(body.pairs) ? (body.pairs as DexPair[]) : [];
  if (body.pair?.pairAddress && !list.some((p) => p.pairAddress === body.pair?.pairAddress)) {
    list.push(body.pair);
  }
  return list;
}

/** Retry rate limits and server errors. A 404 will not get better if we ask again. */
export function shouldRetryStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export function helpfulUpstreamError(statuses: Array<number | string>): string {
  if (statuses.some((s) => s === 429)) {
    return "The pool data is busy right now. Wait a few seconds and try again. Nothing was traded.";
  }
  if (statuses.some((s) => s === "timeout")) {
    return "The pool data took too long to answer. Try again in a moment. Nothing was traded.";
  }
  return "We couldn't read that pool just now. Try again in a moment. Nothing was traded.";
}

type GeckoTokenRef = { id?: string };
type GeckoPool = {
  attributes?: {
    address?: string;
    name?: string;
    base_token_price_usd?: string;
    quote_token_price_usd?: string;
    reserve_in_usd?: string;
    fdv_usd?: string | null;
    market_cap_usd?: string | null;
  };
  relationships?: {
    base_token?: { data?: GeckoTokenRef };
    quote_token?: { data?: GeckoTokenRef };
    dex?: { data?: { id?: string } };
  };
};

function mintFromGeckoId(id: string | undefined): string {
  if (!id) return "";
  const i = id.indexOf("_");
  return i >= 0 ? id.slice(i + 1) : id;
}

/** GeckoTerminal lists USD reserves, not token balances. Split the reserve in half at the spot price. */
export function pairsFromGecko(data: unknown): DexPair[] {
  if (!data || typeof data !== "object") return [];
  const body = data as { data?: GeckoPool | GeckoPool[] };
  const rows = Array.isArray(body.data) ? body.data : body.data ? [body.data] : [];
  const out: DexPair[] = [];
  for (const row of rows) {
    const attr = row.attributes;
    const address = attr?.address;
    if (!address) continue;
    const price = pos(attr?.base_token_price_usd);
    const quotePx = pos(attr?.quote_token_price_usd);
    const reserve = pos(attr?.reserve_in_usd);
    if (!price || !quotePx || !reserve) continue;
    const sideUsd = reserve / 2;
    const parts = (attr?.name || "").split("/").map((s) => s.trim());
    const baseMint = mintFromGeckoId(row.relationships?.base_token?.data?.id);
    const quoteMint = mintFromGeckoId(row.relationships?.quote_token?.data?.id);
    if (!baseMint || !quoteMint) continue;
    out.push({
      dexId: row.relationships?.dex?.data?.id || "pool",
      url: `https://dexscreener.com/solana/${address}`,
      pairAddress: address,
      labels: [],
      baseToken: { address: baseMint, name: parts[0] || undefined, symbol: parts[0] || "token" },
      quoteToken: { address: quoteMint, name: parts[1] || undefined, symbol: parts[1] || "quote" },
      priceNative: String(price / quotePx),
      priceUsd: String(price),
      liquidity: { usd: reserve, base: sideUsd / price, quote: sideUsd / quotePx },
      fdv: pos(attr?.fdv_usd),
      marketCap: pos(attr?.market_cap_usd),
    });
  }
  return out;
}

export function liveErrorMessage(reason: Exclude<LiveBuild, { ok: true }>["reason"]): string {
  if (reason === "no-reserves") return "That pool has no tokens in it yet.";
  if (reason === "no-supply") return "Found a pool, but not how many tokens exist.";
  if (reason === "no-price") return "Found a pool, but not the dollar price of its quote token.";
  return "No liquidity pool found for that address.";
}
