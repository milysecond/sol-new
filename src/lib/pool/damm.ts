/**
 * Meteora DAMM v2 (cp-amm) pool creator: shared constants, input validation
 * and display math. Pure: no SDK, no RPC, safe in client and server bundles.
 * The exact sqrt price / liquidity is computed server-side with the official
 * SDK (src/lib/pool/build.ts); these helpers mirror it for live previews.
 */
import { PublicKey } from "@solana/web3.js";

/** Mainnet DAMM v2 program (same ID as CP_AMM_PROGRAM_ID in @meteora-ag/cp-amm-sdk). */
export const DAMM_V2_PROGRAM_ID = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export type QuoteSymbol = "SOL" | "USDC";

export const QUOTES: Record<QuoteSymbol, { mint: string; decimals: number; symbol: QuoteSymbol; min: number }> = {
  SOL: { mint: WSOL_MINT, decimals: 9, symbol: "SOL", min: 0.01 },
  USDC: { mint: USDC_MINT, decimals: 6, symbol: "USDC", min: 1 },
};

/** Static base-fee tiers (bps) offered in the UI. */
export const FEE_TIERS_BPS = [25, 100, 200, 400] as const;
export type FeeTierBps = (typeof FEE_TIERS_BPS)[number];
export const DEFAULT_FEE_BPS: FeeTierBps = 100;

/** SOL kept back for rent + network fees when the quote is SOL. */
export const SOL_RESERVE_LAMPORTS = BigInt(20_000_000);

/** sol.new Jupiter referral (matches token pages / notify). */
export const JUP_REF_ID = "yfgv2ibxy07v";

export function jupiterBuyUrl(mint: string): string {
  return `https://jup.ag/tokens/${mint}?refId=${JUP_REF_ID}`;
}

export function meteoraPoolUrl(pool: string): string {
  return `https://app.meteora.ag/dammv2/${pool}`;
}

export function solscanTxUrl(sig: string): string {
  return `https://solscan.io/tx/${sig}`;
}

export function solscanAccountUrl(addr: string): string {
  return `https://solscan.io/account/${addr}`;
}

/** Customizable-pool PDA: one per token pair (seeds "cpool" + larger key + smaller key). */
export function deriveCustomizablePool(mintA: string, mintB: string): string {
  const a = new PublicKey(mintA).toBuffer();
  const b = new PublicKey(mintB).toBuffer();
  const [first, second] = Buffer.compare(a, b) === 1 ? [a, b] : [b, a];
  return PublicKey.findProgramAddressSync(
    [Buffer.from("cpool"), first, second],
    new PublicKey(DAMM_V2_PROGRAM_ID),
  )[0].toBase58();
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isMintAddress(s: unknown): s is string {
  if (typeof s !== "string" || !BASE58.test(s)) return false;
  try {
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

/** "1,234.5" → raw bigint at `decimals`, or null when malformed / too precise. */
export function parseUiAmount(input: unknown, decimals: number): bigint | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const s = String(input).replace(/[,_\s]/g, "");
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  if (frac.length > decimals) return null;
  const raw = BigInt((whole || "0") + frac.padEnd(decimals, "0"));
  return raw;
}

/** raw bigint → plain decimal string (no grouping), trailing zeros trimmed. */
export function formatRaw(raw: bigint, decimals: number): string {
  const neg = raw < BigInt(0);
  const v = neg ? -raw : raw;
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals) || "0";
  const frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Share of `balance` (raw) as a raw amount, e.g. pct=10 → 10%. */
export function pctOf(balance: bigint, pct: number): bigint {
  const bp = BigInt(Math.round(pct * 100));
  return (balance * bp) / BigInt(10_000);
}

// Full-range sqrt price bounds (Q64) — MIN_SQRT_PRICE / MAX_SQRT_PRICE in the SDK.
const Q64 = 2 ** 64;
const MIN_SQRT = 4295048016 / Q64;
const MAX_SQRT = 79226673521066979257578248091 / Q64;

/**
 * Initial price in quote per 1 base token (UI units) for a full-range pool.
 * Same closed form as the SDK's calculateInitSqrtPrice:
 *   sqrtP = ((pa − x·y) + √((x·y − pa)² + 4y)) / 2,  x = 1/pb,  y = rawB/rawA
 */
export function initialPrice(baseRaw: bigint, baseDecimals: number, quoteRaw: bigint, quoteDecimals: number): number {
  if (baseRaw <= BigInt(0) || quoteRaw <= BigInt(0)) return 0;
  const y = Number(quoteRaw) / Number(baseRaw);
  const xy = y / MAX_SQRT;
  const sqrtP = (MIN_SQRT - xy + Math.sqrt((xy - MIN_SQRT) ** 2 + 4 * y)) / 2;
  return sqrtP * sqrtP * 10 ** (baseDecimals - quoteDecimals);
}

/** Implied fully diluted value in quote units (price × total supply). */
export function impliedFdv(price: number, supplyRaw: bigint, baseDecimals: number): number {
  return price * Number(formatRaw(supplyRaw, baseDecimals));
}

/** Compact number for prices and caps: 0.000001234, 12.3K, 4.5M. */
export function compactNumber(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const a = Math.abs(n);
  if (a >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  if (a >= 1) return n.toFixed(4).replace(/\.?0+$/, "");
  return n.toPrecision(4);
}

export type PoolInput = {
  owner: string;
  baseMint: string;
  quote: QuoteSymbol;
  baseAmount: string;
  quoteAmount: string;
  feeBps: FeeTierBps;
  lockLiquidity: boolean;
};

export type PoolValidation =
  | { ok: true; value: PoolInput; baseRaw: bigint; quoteRaw: bigint }
  | { ok: false; error: string };

/**
 * Validate the shape of a build request. Balance checks need chain data and
 * happen in the build route; `baseDecimals` must come from the on-chain mint.
 */
export function validatePoolInput(body: Record<string, unknown>, baseDecimals: number): PoolValidation {
  if (!isMintAddress(body.owner)) return { ok: false, error: "Connect a wallet first" };
  if (!isMintAddress(body.baseMint)) return { ok: false, error: "Enter a valid token mint address" };
  const quote = body.quote === "USDC" ? "USDC" : body.quote === "SOL" || body.quote == null ? "SOL" : null;
  if (!quote) return { ok: false, error: "Quote must be SOL or USDC" };
  const q = QUOTES[quote];
  if (body.baseMint === q.mint) return { ok: false, error: "Base and quote tokens must differ" };
  if (body.baseMint === WSOL_MINT || body.baseMint === USDC_MINT) {
    return { ok: false, error: "Pick your own token as the base token" };
  }
  const feeBps = Number(body.feeBps ?? DEFAULT_FEE_BPS);
  if (!(FEE_TIERS_BPS as readonly number[]).includes(feeBps)) return { ok: false, error: "Pick a fee tier" };
  const baseRaw = parseUiAmount(body.baseAmount, baseDecimals);
  if (baseRaw === null || baseRaw <= BigInt(0)) return { ok: false, error: "Enter how many tokens to add" };
  if (baseRaw > BigInt("0xffffffffffffffff")) return { ok: false, error: "Token amount is too large" };
  const quoteRaw = parseUiAmount(body.quoteAmount, q.decimals);
  if (quoteRaw === null || quoteRaw <= BigInt(0)) return { ok: false, error: `Enter how much ${quote} to add` };
  const minRaw = parseUiAmount(String(q.min), q.decimals)!;
  if (quoteRaw < minRaw) return { ok: false, error: `Add at least ${q.min} ${quote}` };
  return {
    ok: true,
    baseRaw,
    quoteRaw,
    value: {
      owner: body.owner as string,
      baseMint: body.baseMint as string,
      quote,
      baseAmount: formatRaw(baseRaw, baseDecimals),
      quoteAmount: formatRaw(quoteRaw, q.decimals),
      feeBps: feeBps as FeeTierBps,
      lockLiquidity: body.lockLiquidity === true,
    },
  };
}

/** Balance check shared by the page (inline errors) and the build route. */
export function balanceError(opts: {
  quote: QuoteSymbol;
  baseRaw: bigint;
  quoteRaw: bigint;
  baseBalance: bigint;
  solLamports: bigint;
  usdcBalance: bigint;
  symbol?: string;
  reserveLamports?: bigint;
}): string | null {
  const reserve = opts.reserveLamports ?? SOL_RESERVE_LAMPORTS;
  if (opts.baseRaw > opts.baseBalance) return `Not enough ${opts.symbol || "tokens"} in your wallet`;
  if (opts.quote === "USDC" && opts.quoteRaw > opts.usdcBalance) return "Not enough USDC in your wallet";
  const needSol = (opts.quote === "SOL" ? opts.quoteRaw : BigInt(0)) + reserve;
  if (needSol > opts.solLamports) {
    return opts.quote === "SOL"
      ? `Not enough SOL: you need ${formatRaw(needSol, 9)} SOL including ~${formatRaw(reserve, 9)} SOL for pool rent and fees`
      : `You need ~${formatRaw(reserve, 9)} SOL for pool rent and fees`;
  }
  return null;
}
