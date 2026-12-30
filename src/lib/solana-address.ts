/**
 * Shared Solana address cleaning + validation.
 *
 * Pasted addresses often carry invisible characters (zero-width spaces, LTR marks,
 * BOMs, soft hyphens), quotes, or arrive as a `solana:` URI / explorer URL. Any of
 * those make `new PublicKey()` throw, so valid addresses looked "invalid".
 */
import { PublicKey } from "@solana/web3.js";

const INVISIBLE_RE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
const WHITESPACE_RE = /\s+/g;
const WRAP_START_RE = /^["'`\u201C\u201D\u2018\u2019(\[{<]+/;
const WRAP_END_RE = /["'`\u201C\u201D\u2018\u2019)\]}>.,;:]+$/;
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BASE58_SEGMENT_RE = /[1-9A-HJ-NP-Za-km-z]{32,44}/;

const INPUT_WRAP_END_RE = /["'`\u201C\u201D\u2018\u2019)\]}>,;:]+$/;

function stripWrapping(s: string, typing = false): string {
  let prev: string;
  do {
    prev = s;
    s = s.replace(WRAP_START_RE, "").replace(typing ? INPUT_WRAP_END_RE : WRAP_END_RE, "");
  } while (s !== prev);
  return s;
}

/**
 * Strip whitespace, zero-width/bidi/BOM/soft-hyphen chars and wrapping quotes or
 * brackets; pull the address out of `solana:<addr>` URIs and explorer/sol.new URLs.
 * Non-address input (e.g. `name.sol`) comes back cleaned but otherwise unchanged.
 */
function cleanAddress(raw: unknown, typing: boolean): string {
  let s = stripWrapping(String(raw ?? "").replace(INVISIBLE_RE, "").replace(WHITESPACE_RE, ""), typing);
  if (/^solana:/i.test(s)) {
    s = stripWrapping(s.slice("solana:".length).replace(/^\/\//, "").split(/[?#]/)[0] ?? "", typing);
  } else if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const segs = u.pathname.split("/").map((p) => decodeURIComponent(p));
      const hit = segs.find((p) => BASE58_RE.test(p));
      if (hit) return hit;
      for (const key of ["address", "account", "mint", "to", "recipient", "wallet"]) {
        const v = u.searchParams.get(key);
        if (v && BASE58_RE.test(v.trim())) return v.trim();
      }
      const m = BASE58_SEGMENT_RE.exec(u.pathname);
      if (m && BASE58_RE.test(m[0])) return m[0];
    } catch {
      /* fall through to cleaned string */
    }
  }
  return s;
}

export function cleanSolanaAddress(raw: unknown): string {
  return cleanAddress(raw, false);
}

/**
 * Clean an address field while the user is still editing it.
 * A trailing "." must stay: it is the separator in "name.sol" and
 * "sub.name.sol". Final parsing/resolution still uses cleanSolanaAddress.
 */
export function cleanAddressInput(raw: unknown): string {
  return cleanAddress(raw, true);
}

/** Clean pasted text, keeping the dot only when the paste is an unfinished domain. */
export function cleanPastedAddressInput(raw: unknown): string {
  const input = cleanAddressInput(raw);
  if (input.endsWith(".") && !isValidSolanaAddress(input)) {
    const cleaned = cleanSolanaAddress(input);
    if (/\.(sol|sns|bonk|skr)$/i.test(cleaned)) return cleaned;
    return input;
  }
  return cleanSolanaAddress(input);
}

/** Cleaned, exact 32-byte public key (32–44 base58 chars), or null. */
export function parseSolanaAddress(raw: unknown, opts: { requireOnCurve?: boolean } = {}): PublicKey | null {
  const s = cleanSolanaAddress(raw);
  if (!BASE58_RE.test(s)) return null;
  try {
    const k = new PublicKey(s);
    const bytes = k.toBytes();
    if (bytes.length !== 32) return null;
    if (opts.requireOnCurve && !PublicKey.isOnCurve(bytes)) return null;
    return k;
  } catch {
    return null;
  }
}

export function isValidSolanaAddress(raw: unknown, opts: { requireOnCurve?: boolean } = {}): boolean {
  return parseSolanaAddress(raw, opts) !== null;
}
