/**
 * Fair clearing-price math + human-readable price formatting.
 *
 * Clearing price = total quote deposited / pool token allocation (everyone pays
 * the same price per token). Math runs on raw integer units (BigInt) so SOL
 * (9 dp) and USDC (6 dp) quotes and the 9-dp, 1B-supply token never lose
 * precision or divide by the wrong 10^decimals.
 */

export const FAIR_TOKEN_DECIMALS_DEFAULT = 9;

function toBig(v: string | number | bigint | null | undefined): bigint | null {
  if (v === null || v === undefined || v === "") return null;
  try {
    if (typeof v === "bigint") return v;
    if (typeof v === "number") return Number.isFinite(v) ? BigInt(Math.trunc(v)) : null;
    const s = v.trim();
    if (!/^-?\d+$/.test(s)) return null;
    return BigInt(s);
  } catch {
    return null;
  }
}

/** Decimal places kept internally for price ratios. */
const PRICE_SCALE_DP = 30;

/** Exact decimal string of num/den (truncated to `dp` places, trailing zeros trimmed). */
function ratioToDecimal(num: bigint, den: bigint, dp: number): string {
  if (num <= BigInt(0) || den <= BigInt(0)) return "0";
  const scaled = (num * BigInt(10) ** BigInt(dp)) / den;
  const s = scaled.toString().padStart(dp + 1, "0");
  const whole = s.slice(0, s.length - dp);
  const frac = s.slice(s.length - dp).replace(/0+$/, "");
  return frac ? whole + "." + frac : whole;
}

export interface FairClearingPriceInput {
  /** Total quote deposited, raw units (lamports for SOL, 1e-6 for USDC). */
  raisedRaw: string | number | bigint | null | undefined;
  /** Pool token allocation, raw base units. */
  poolAllocationRaw: string | number | bigint | null | undefined;
  quoteDecimals: number;
  tokenDecimals?: number;
  /** Total token supply, raw base units (defaults to 1B tokens at tokenDecimals). */
  totalSupplyRaw?: string | number | bigint | null;
}

export interface FairClearingPrice {
  /** Quote units per token, exact decimal string ("0" when there are no deposits). */
  price: string;
  /** Quote units per token as a number (for USD conversion). */
  priceNumber: number;
  /** Implied fully diluted value in quote units (price x total supply). */
  fdv: string;
  fdvNumber: number;
  hasPrice: boolean;
}

/** Clearing price + implied FDV from raw on-chain amounts. Zero-deposit pools return zeros. */
export function fairClearingPrice(input: FairClearingPriceInput): FairClearingPrice {
  const td = input.tokenDecimals ?? FAIR_TOKEN_DECIMALS_DEFAULT;
  const qd = input.quoteDecimals;
  const raised = toBig(input.raisedRaw) ?? BigInt(0);
  const pool = toBig(input.poolAllocationRaw) ?? BigInt(0);
  const supply = toBig(input.totalSupplyRaw ?? null) ?? BigInt(1_000_000_000) * BigInt(10) ** BigInt(td);
  if (raised <= BigInt(0) || pool <= BigInt(0)) {
    return { price: "0", priceNumber: 0, fdv: "0", fdvNumber: 0, hasPrice: false };
  }
  // price = (raised / 10^qd) / (pool / 10^td)
  const price = ratioToDecimal(raised * BigInt(10) ** BigInt(td), pool * BigInt(10) ** BigInt(qd), PRICE_SCALE_DP);
  // fdv = raised / 10^qd * supply / pool
  const fdv = ratioToDecimal(raised * supply, pool * BigInt(10) ** BigInt(qd), 12);
  return { price, priceNumber: Number(price), fdv, fdvNumber: Number(fdv), hasPrice: true };
}

/** JS number -> plain decimal string, never exponential notation. */
export function toPlainDecimal(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const s = Math.abs(n).toString();
  const m = /^(\d*\.?\d*)e([+-]?\d+)$/i.exec(s);
  if (!m) return trimPlain(s);
  const [, mant, expStr] = m;
  const exp = Number(expStr);
  const [w, f = ""] = mant.split(".");
  const digits = w + f;
  const pointPos = w.length + exp;
  let out: string;
  if (pointPos <= 0) out = "0." + "0".repeat(-pointPos) + digits;
  else if (pointPos >= digits.length) out = digits + "0".repeat(pointPos - digits.length);
  else out = digits.slice(0, pointPos) + "." + digits.slice(pointPos);
  return trimPlain(out);
}

function trimPlain(t: string): string {
  let s = t.replace(/^0+(?=\d)/, "");
  if (s.startsWith(".")) s = "0" + s;
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s || "0";
}

function normalizeDecimalString(s: string): string {
  const t = s.trim();
  if (!t || !/^\d*\.?\d*(e[+-]?\d+)?$/i.test(t) || !/\d/.test(t)) return "0";
  if (/[eE]/.test(t)) return toPlainDecimal(Number(t));
  return trimPlain(t);
}

const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
function subscript(n: number): string {
  return String(n)
    .split("")
    .map((d) => SUBSCRIPTS[Number(d)])
    .join("");
}

/** Round a significant-digit string to `sig` digits. */
function roundSignificant(digits: string, sig: number): { digits: string; carry: boolean } {
  if (digits.length <= sig) return { digits: digits.replace(/0+$/, "") || "0", carry: false };
  let n = BigInt(digits.slice(0, sig));
  if (Number(digits[sig]) >= 5) n += BigInt(1);
  const out = n.toString();
  if (out.length > sig) return { digits: "1", carry: true };
  return { digits: out.padStart(sig, "0").replace(/0+$/, "") || "0", carry: false };
}

export interface FormatPriceOptions {
  /** Significant digits to keep (default 4). */
  sig?: number;
  /** Subscript zero-count notation for tiny prices (default true). */
  subscript?: boolean;
}

/**
 * Human-readable price:
 *  - >= 1       -> grouped, up to a few decimals ("1,234.5")
 *  - >= 0.0001  -> normal decimals with `sig` significant digits ("0.01234")
 *  - < 0.0001   -> subscript zero count ("0.0₈119"), never "1.19e-9" or "0.0000"
 */
export function formatPriceHuman(value: string | number, opts: FormatPriceOptions = {}): string {
  const sig = opts.sig ?? 4;
  const useSub = opts.subscript ?? true;
  const plain = typeof value === "number" ? toPlainDecimal(value) : normalizeDecimalString(value);
  if (plain === "0") return "0";
  const [whole, frac = ""] = plain.split(".");
  if (whole !== "0") {
    return Number(plain).toLocaleString("en-US", { maximumFractionDigits: Math.max(2, sig - whole.length) });
  }
  const leadingZeros = frac.length - frac.replace(/^0+/, "").length;
  const kept = roundSignificant(frac.slice(leadingZeros), sig);
  const zeros = kept.carry ? leadingZeros - 1 : leadingZeros;
  const digits = kept.carry ? "1" : kept.digits;
  if (zeros < 0) return "1";
  if (useSub && zeros >= 4) return "0.0" + subscript(zeros) + digits;
  return "0." + "0".repeat(zeros) + digits;
}

/** Full exact value as a plain decimal (no exponent), for tooltips. */
export function formatPriceExact(value: string | number): string {
  return typeof value === "number" ? toPlainDecimal(value) : normalizeDecimalString(value);
}

/** USD value of a quote-denominated amount/price. USDC is ~ $1; SOL uses live SOL/USD. */
export function quoteToUsd(
  amountQuote: string | number,
  quoteSymbol: "SOL" | "USDC",
  solUsd: number | null | undefined,
): number | null {
  const p = typeof amountQuote === "number" ? amountQuote : Number(amountQuote);
  if (!Number.isFinite(p) || p <= 0) return null;
  if (quoteSymbol === "USDC") return p;
  if (solUsd == null || !Number.isFinite(solUsd) || solUsd <= 0) return null;
  return p * solUsd;
}

/** USD price with the same tiny-price rules; "$—" when unknown. */
export function formatUsdPrice(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd) || usd <= 0) return "$—";
  return "$" + formatPriceHuman(usd);
}

/** USD total (FDV / raised) — 2 dp normally, tiny-price rules under $0.01, "$—" when unknown. */
export function formatUsdTotal(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return "$—";
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return "$" + formatPriceHuman(usd, { sig: 3 });
  return "$" + usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Quote amount total (FDV): SOL up to 4 dp (tiny-price rules when very small), USDC 2 dp. */
export function formatQuoteTotal(amount: string | number, quoteSymbol: "SOL" | "USDC"): string {
  const plain = typeof amount === "number" ? toPlainDecimal(amount) : normalizeDecimalString(amount);
  const n = Number(plain);
  if (!Number.isFinite(n) || n === 0) return "0";
  if (n < 0.0001) return formatPriceHuman(plain);
  if (quoteSymbol === "USDC") {
    if (n < 0.01) return formatPriceHuman(plain);
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 6 : 4 });
}
