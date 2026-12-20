/**
 * Security audit H-1: validation and caps for token records saved via
 * POST /api/token and for off-chain metadata echoed by GET /api/token/[mint].
 */
import { PublicKey } from "@solana/web3.js";
import { parseLaunchType } from "@/lib/launch-type";

export const TOKEN_LIMITS = {
  name: 64,
  symbol: 16,
  description: 500,
  url: 512,
  supply: 64,
} as const;

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidPubkey(v: unknown): v is string {
  if (typeof v !== "string" || !BASE58_RE.test(v)) return false;
  try {
    new PublicKey(v);
    return true;
  } catch {
    return false;
  }
}

/** https: URLs only, capped length. Rejects javascript:, data:, http:, etc. */
export function isHttpsUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length === 0 || v.length > TOKEN_LIMITS.url) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

export interface TokenPostInput {
  wallet: string;
  name: string;
  symbol: string;
  supply?: string;
  description?: string;
  imageUrl?: string;
  metadataUri?: string;
  mintAddress?: string;
  network?: string;
  /** Launch type for the Telegram alert (allowlisted). */
  launchType?: string;
}

const isPresent = (v: unknown) => v !== undefined && v !== null && v !== "";

/** Returns an error message, or null when the body is acceptable. */
export function validateTokenPost(data: unknown): string | null {
  if (!data || typeof data !== "object") return "Invalid body";
  const d = data as Record<string, unknown>;
  if (!d.wallet || !d.name || !d.symbol) return "Missing fields";
  if (!isValidPubkey(d.wallet)) return "Invalid wallet";
  if (typeof d.name !== "string" || d.name.length > TOKEN_LIMITS.name) return "Invalid name";
  if (typeof d.symbol !== "string" || d.symbol.length > TOKEN_LIMITS.symbol) return "Invalid symbol";
  if (isPresent(d.supply) && (typeof d.supply !== "string" || d.supply.length > TOKEN_LIMITS.supply)) return "Invalid supply";
  if (isPresent(d.description) && (typeof d.description !== "string" || d.description.length > TOKEN_LIMITS.description)) {
    return "Invalid description";
  }
  if (isPresent(d.imageUrl) && !isHttpsUrl(d.imageUrl)) return "Invalid imageUrl";
  if (isPresent(d.metadataUri) && !isHttpsUrl(d.metadataUri)) return "Invalid metadataUri";
  if (isPresent(d.mintAddress) && !isValidPubkey(d.mintAddress)) return "Invalid mintAddress";
  if (isPresent(d.network) && d.network !== "mainnet" && d.network !== "devnet") return "Invalid network";
  if (isPresent(d.launchType) && !parseLaunchType(d.launchType)) return "Invalid launchType";
  return null;
}

/** Cap untrusted text read from off-chain metadata (keeps response shape). */
export function capText(v: unknown, max: number): string | null {
  return typeof v === "string" && v ? v.slice(0, max) : null;
}

/** Untrusted image URL from off-chain metadata: https only, else null. */
export function safeImageUrl(v: unknown): string | null {
  return isHttpsUrl(v) ? v : null;
}
