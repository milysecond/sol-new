/**
 * Shared validation for the /testers form (client + server).
 */
import { parseSolanaAddress } from "./solana-address";

export const TESTERS_LIMITS = {
  feedbackMin: 3,
  feedbackMax: 4000,
  emailMax: 254,
  videoUrlMax: 1000,
  /** Direct upload cap (MB). */
  videoMaxBytes: 50 * 1024 * 1024,
} as const;

export const VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
};

export const VIDEO_KEY_RE = /^testers\/[a-f0-9]{32}\.(mp4|mov|webm|m4v)$/;

/** Base58 Solana public key (accepts pasted solana: URIs / explorer URLs). */
export function normalizeWallet(raw: unknown): string | null {
  const k = parseSolanaAddress(raw);
  return k ? k.toBase58() : null;
}

export function normalizeEmail(raw: unknown): string | null {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!email || email.length > TESTERS_LIMITS.emailMax) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

/** "@name", "name", or an x.com / twitter.com profile URL -> "@name". */
export function normalizeXHandle(raw: unknown): string | null {
  let s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(@?[A-Za-z0-9_]+)/i);
  if (m) s = m[1];
  s = s.replace(/^@+/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(s)) return null;
  return `@${s}`;
}

export function normalizeVideoUrl(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s || s.length > TESTERS_LIMITS.videoUrlMax) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".") || /\s/.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function normalizeFeedback(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/\r\n/g, "\n").trim();
  if (s.length < TESTERS_LIMITS.feedbackMin || s.length > TESTERS_LIMITS.feedbackMax) return null;
  return s;
}
