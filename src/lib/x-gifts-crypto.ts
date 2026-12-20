/**
 * Web Crypto helpers for X (@handle) gifts:
 * - AES-256-GCM escrow seed encryption with giftId as AAD (X_GIFT_ESCROW_KEY)
 * - Encrypted/authenticated __Host-solnew_x_session cookie (X_SESSION_SECRET, 15m TTL)
 * - PKCE S256 & URL-safe random IDs
 *
 * Works identically in Node 22 and Cloudflare Workers (workerd).
 */
import { envVar } from "@/lib/env-var";

export const X_SESSION_COOKIE = "__Host-solnew_x_session";
export const X_STATE_COOKIE = "__Host-solnew_x_state";
export const X_SESSION_TTL_SEC = 15 * 60; // 15 minutes
export const X_STATE_TTL_SEC = 10 * 60; // 10 minutes

const SESSION_AAD = new TextEncoder().encode("solnew_x_session:v1");

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(s: string): Uint8Array {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  return fromBase64(padded);
}

export function randomUrlSafeId(numBytes = 12): string {
  const buf = new Uint8Array(numBytes);
  crypto.getRandomValues(buf);
  return toBase64Url(buf);
}

async function importAesKey(keyB64: string, label: string): Promise<CryptoKey> {
  const raw = fromBase64(keyB64.trim());
  if (raw.length !== 32) {
    throw new Error(`${label} must decode to exactly 32 bytes`);
  }
  return crypto.subtle.importKey(
    "raw",
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export function escrowKeyConfigured(): boolean {
  return Boolean(envVar("X_GIFT_ESCROW_KEY"));
}

export function xOAuthConfigured(): boolean {
  return Boolean(envVar("X_CLIENT_ID") && envVar("X_CLIENT_SECRET"));
}

export function sessionSecretConfigured(): boolean {
  return Boolean(envVar("X_SESSION_SECRET"));
}

/**
 * Encrypt a 32-byte Solana escrow seed using AES-256-GCM with `giftId` as AAD.
 */
export async function encryptEscrowSeed(
  seed: Uint8Array,
  giftId: string,
  keyB64?: string,
): Promise<{ encSeed: string; encIv: string }> {
  if (seed.length !== 32) throw new Error("Escrow seed must be 32 bytes");
  if (!giftId) throw new Error("giftId is required for AAD");
  const k = keyB64 ?? envVar("X_GIFT_ESCROW_KEY");
  if (!k) throw new Error("X_GIFT_ESCROW_KEY is not configured");

  const cryptoKey = await importAesKey(k, "X_GIFT_ESCROW_KEY");
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aad = new TextEncoder().encode(giftId);

  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    cryptoKey,
    seed.buffer.slice(seed.byteOffset, seed.byteOffset + seed.byteLength) as ArrayBuffer,
  );

  return {
    encSeed: toBase64(new Uint8Array(ct)),
    encIv: toBase64(iv),
  };
}

/**
 * Decrypt a 32-byte Solana escrow seed using AES-256-GCM with `giftId` as AAD.
 * Throws if tampered, wrong key, or AAD mismatch.
 */
export async function decryptEscrowSeed(
  encSeed: string,
  encIv: string,
  giftId: string,
  keyB64?: string,
): Promise<Uint8Array> {
  if (!encSeed || !encIv || !giftId) {
    throw new Error("Missing encrypted escrow seed");
  }
  const k = keyB64 ?? envVar("X_GIFT_ESCROW_KEY");
  if (!k) throw new Error("X_GIFT_ESCROW_KEY is not configured");

  const cryptoKey = await importAesKey(k, "X_GIFT_ESCROW_KEY");
  const iv = fromBase64(encIv);
  const ct = fromBase64(encSeed);
  const aad = new TextEncoder().encode(giftId);

  const pt = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
      additionalData: aad,
    },
    cryptoKey,
    ct.buffer.slice(ct.byteOffset, ct.byteOffset + ct.byteLength) as ArrayBuffer,
  );

  const out = new Uint8Array(pt);
  if (out.length !== 32) throw new Error("Decrypted seed has invalid length");
  return out;
}

export interface XSessionPayload {
  xId: string;
  username: string;
  iat: number;
  exp: number;
}

/**
 * Create an encrypted + authenticated short-lived X session token (15-min TTL)
 * using AES-256-GCM with X_SESSION_SECRET.
 */
export async function createXSessionToken(
  user: { xId: string; username: string },
  secretB64?: string,
  nowSec = Math.floor(Date.now() / 1000),
  ttlSec = X_SESSION_TTL_SEC,
): Promise<string> {
  const s = secretB64 ?? envVar("X_SESSION_SECRET");
  if (!s) throw new Error("X_SESSION_SECRET is not configured");
  const cryptoKey = await importAesKey(s, "X_SESSION_SECRET");

  const payload: XSessionPayload = {
    xId: user.xId.trim(),
    username: user.username.trim().toLowerCase(),
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const pt = new TextEncoder().encode(JSON.stringify(payload));
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: SESSION_AAD },
    cryptoKey,
    pt,
  );

  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ct))}`;
}

/**
 * Verify and decrypt an X session token. Returns null on any tamper,
 * expiry, malformed input, or missing secret.
 */
export async function verifyXSessionToken(
  token: string | null | undefined,
  secretB64?: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<XSessionPayload | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const s = secretB64 ?? envVar("X_SESSION_SECRET");
  if (!s) return null;

  try {
    const cryptoKey = await importAesKey(s, "X_SESSION_SECRET");
    const iv = fromBase64Url(parts[0]);
    const ct = fromBase64Url(parts[1]);
    if (iv.length !== 12 || ct.length < 16) return null;

    const pt = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
        additionalData: SESSION_AAD,
      },
      cryptoKey,
      ct.buffer.slice(ct.byteOffset, ct.byteOffset + ct.byteLength) as ArrayBuffer,
    );
    const parsed = JSON.parse(new TextDecoder().decode(pt)) as Partial<XSessionPayload>;
    if (
      typeof parsed.xId !== "string" ||
      !parsed.xId ||
      typeof parsed.username !== "string" ||
      !parsed.username ||
      typeof parsed.exp !== "number" ||
      typeof parsed.iat !== "number"
    ) {
      return null;
    }
    if (nowSec >= parsed.exp) return null;
    return {
      xId: parsed.xId,
      username: parsed.username.toLowerCase(),
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/** Generate a PKCE S256 verifier + challenge pair for X OAuth 2.0. */
export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const codeVerifier = toBase64Url(bytes);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier),
  );
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
}

export function cookieOptions(maxAgeSec: number) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSec,
  };
}
