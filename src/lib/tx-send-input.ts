/** Input validation + rate rules for POST /api/tx/send (audit H-2). */
import type { RateRule } from "@/lib/rate-limit";

/** A Solana v1 (SIMD-0385) tx is ≤4,096 bytes ≈ 5,464 base64 chars; leave modest headroom. */
export const TX_SEND_MAX_B64 = 6144;
export const TX_SEND_MIN_B64 = 32;

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export type TxSendParsed = { b64: string; skipPreflight: boolean };

/** Returns parsed input, or an error string suitable for a 400 response. */
export function parseTxSendBody(body: unknown): TxSendParsed | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Invalid request body" };
  }
  const { transaction, skipPreflight } = body as Record<string, unknown>;
  if (typeof transaction !== "string") return { error: "Missing signed transaction" };
  const b64 = transaction.trim();
  if (b64.length < TX_SEND_MIN_B64) return { error: "Missing signed transaction" };
  if (b64.length > TX_SEND_MAX_B64) return { error: "Transaction too large" };
  if (b64.length % 4 !== 0 || !B64_RE.test(b64)) {
    return { error: "Transaction must be base64" };
  }
  if (skipPreflight !== undefined && typeof skipPreflight !== "boolean") {
    return { error: "skipPreflight must be a boolean" };
  }
  return { b64, skipPreflight: skipPreflight === true };
}

/** Per-IP burst + sustained limits, plus a global cap to bound RPC credit burn. */
export function txSendRateRules(ip: string): RateRule[] {
  return [
    { key: `tx-send:ip:${ip}`, limit: 30, windowSec: 60 },
    { key: `tx-send:ip:${ip}`, limit: 300, windowSec: 3600 },
    { key: "tx-send:global", limit: 600, windowSec: 60 },
  ];
}
