/**
 * /ramp — deeplink into Stripe's hosted Crypto Onramp (crypto.link.com).
 *
 * /ramp parses query params, picks the destination Solana wallet (query param,
 * else the saved sol.new wallet in localStorage), asks /api/stripe/onramp for a
 * session locked to that wallet, and sends the browser to Stripe's hosted
 * checkout (session.redirect_url on crypto.link.com). Pure helpers live here so
 * they can be unit-tested.
 */
import { isValidSolanaAddress, cleanSolanaAddress } from "./solana-address";

export type RampAsset = "sol" | "usdc";

export const RAMP_MIN_USD = 5;
export const RAMP_MAX_USD = 10_000;
export const RAMP_DEFAULT_ASSET: RampAsset = "sol";

export const RAMP_ADDRESS_KEYS = ["address", "wallet", "wallet_address", "walletAddress", "to"] as const;
export const RAMP_ASSET_KEYS = ["currency", "asset", "token"] as const;
export const RAMP_AMOUNT_KEYS = ["amount", "amountUsd", "amount_usd", "usd"] as const;

export type RampParams = {
  /** Valid destination wallet from the query string, or null. */
  address: string | null;
  /** Raw address param that failed validation, if any. */
  invalidAddress: string | null;
  asset: RampAsset;
  /** USD amount to prefill, or null = user picks on Stripe. */
  amountUsd: number | null;
  /** Human error for a bad amount param, if any. */
  amountError: string | null;
};

function first(q: URLSearchParams, keys: readonly string[]): string | null {
  for (const k of keys) {
    const v = q.get(k);
    if (v != null && v.trim() !== "") return v.trim();
  }
  return null;
}

export function parseRampAsset(raw: string | null | undefined): RampAsset | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase().replace(/^\$/, "");
  if (v === "sol" || v === "solana") return "sol";
  if (v === "usdc") return "usdc";
  return null;
}

export function parseRampParams(search: string | URLSearchParams): RampParams {
  const q = typeof search === "string" ? new URLSearchParams(search) : search;

  const rawAddr = first(q, RAMP_ADDRESS_KEYS);
  let address: string | null = null;
  let invalidAddress: string | null = null;
  if (rawAddr) {
    const cleaned = cleanSolanaAddress(rawAddr);
    if (isValidSolanaAddress(cleaned)) address = cleaned;
    else invalidAddress = rawAddr.slice(0, 80);
  }

  const asset = parseRampAsset(first(q, RAMP_ASSET_KEYS)) ?? RAMP_DEFAULT_ASSET;

  let amountUsd: number | null = null;
  let amountError: string | null = null;
  const rawAmount = first(q, RAMP_AMOUNT_KEYS);
  if (rawAmount) {
    const n = Number(rawAmount.replace(/^\$/, ""));
    if (!Number.isFinite(n) || n < RAMP_MIN_USD || n > RAMP_MAX_USD) {
      amountError = `Amount must be between $${RAMP_MIN_USD} and $${RAMP_MAX_USD.toLocaleString("en-US")} USD.`;
    } else {
      amountUsd = Math.round(n * 100) / 100;
    }
  }

  return { address, invalidAddress, asset, amountUsd, amountError };
}

/** Saved active sol.new wallet from browser storage, if it is a valid address. */
export function savedWalletFrom(storage: Pick<Storage, "getItem"> | null | undefined): string | null {
  try {
    const v = storage?.getItem("sol.new.wallet")?.trim();
    return v && isValidSolanaAddress(v) ? v : null;
  } catch {
    return null;
  }
}

/** Only allow redirects to Stripe-hosted onramp checkout URLs. */
export function isStripeOnrampUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return h === "crypto.link.com" || h === "link.com" || h === "stripe.com" || h.endsWith(".stripe.com");
  } catch {
    return false;
  }
}

export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

export type MoonpayMode = "buy" | "sell";

/** Only allow redirects to MoonPay Hosted buy/sell widgets (live or sandbox). */
export function isMoonpayWidgetUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "buy.moonpay.com" ||
      h === "buy-sandbox.moonpay.com" ||
      h === "sell.moonpay.com" ||
      h === "sell-sandbox.moonpay.com"
    );
  } catch {
    return false;
  }
}
