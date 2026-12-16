/**
 * Vibed Cards (https://vibed.cards/llms.txt) — pure helpers shared by the
 * server routes, the /card page and the unit tests (src/lib/vibed.test.ts).
 * No secrets, no network, no DB here. Runs in workerd, Node and the browser.
 */

export const VIBED_API_BASE = "https://vibed.cards/api/v1";
/** Later top-ups: at least 9 USD on the card. */
export const VIBED_TOPUP_MIN_USD = 9;
/** A new card's first top-up default (the card's own first_topup_min_usd wins). */
export const VIBED_FIRST_TOPUP_MIN_USD = 10;
/** No webhook for the switch-on: poll GET /cards/{id} every 30–60 s. */
export const VIBED_ACTIVATION_POLL_MS = 45_000;
/** Revealed number + CVV are masked again after this long. */
export const VIBED_REVEAL_MS = 30_000;
export const VIBED_SESSION_COOKIE = "vibed_session";
export const VIBED_SESSION_TTL_SEC = 12 * 60 * 60;

/** What the browser gets for a card (never the PAN, CVV or a wallet link). */
export type CardView = {
  id: string;
  status: string;
  last4: string | null;
  expiry: string | null;
  balanceUsd: number | null;
  balanceAsOf: string | null;
  frozen: boolean;
  activationPending: boolean;
  firstTopupMinUsd: number;
  firstTopupDone: boolean;
  walletMethod: string | null;
  lastTopupStatus: string | null;
};

export type CardTxn = {
  id: string;
  description: string;
  amountUsd: number;
  status: string;
  declineReason: string | null;
  date: string | null;
};

// ---------------------------------------------------------------- money rules

export function parseUsd(input: unknown): number {
  if (typeof input === "number") return Number.isFinite(input) ? input : NaN;
  if (typeof input !== "string") return NaN;
  const s = input.trim().replace(/^\$\s*/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Number(s);
}

/** Minimum for the next top-up on this card. */
export function topupMinimum(opts: { firstTopupDone: boolean; firstTopupMinUsd?: number | null }): number {
  if (opts.firstTopupDone) return VIBED_TOPUP_MIN_USD;
  const first = Number(opts.firstTopupMinUsd);
  return Math.max(VIBED_TOPUP_MIN_USD, Number.isFinite(first) && first > 0 ? first : VIBED_FIRST_TOPUP_MIN_USD);
}

export type AmountCheck = { ok: true; amount: number } | { ok: false; error: string };

/** 9 USD minimum; a card's first top-up at least first_topup_min_usd (10). Cents only. */
export function validateTopupAmount(
  input: unknown,
  opts: { firstTopupDone: boolean; firstTopupMinUsd?: number | null; maxUsd?: number },
): AmountCheck {
  const amount = parseUsd(input);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter an amount in USD, like 25 or 25.50." };
  const min = topupMinimum(opts);
  if (amount < min) {
    return {
      ok: false,
      error: opts.firstTopupDone
        ? "The minimum top-up is $" + min + "."
        : "Your card's first top-up must be at least $" + min + ".",
    };
  }
  const max = opts.maxUsd ?? 10_000;
  if (amount > max) return { ok: false, error: "The maximum top-up here is $" + max.toLocaleString("en-US") + "." };
  return { ok: true, amount: Math.round(amount * 100) / 100 };
}

/** Phone for POST /cards: international format, e.g. +14155550123. */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim().replace(/[\s().-]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (!/^\+[1-9]\d{6,14}$/.test(s)) return null;
  return s;
}

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (!s) return null;
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return null;
  return s;
}

/** Client-made Idempotency-Key (crypto.randomUUID per submit; retries reuse it). */
export function isIdempotencyKey(k: unknown): k is string {
  return typeof k === "string" && /^[A-Za-z0-9-]{16,64}$/.test(k);
}

// ---------------------------------------------------------------- errors

/** Plain-language message for a Vibed API error (status + error.code). */
export function vibedErrorMessage(status: number, code?: string | null): string {
  switch (code) {
    case "INSUFFICIENT_BALANCE":
      return "Cards are paused: the sol.new card balance needs a top-up. Please try again later.";
    case "CARD_NOT_ACTIVE":
      return "Your card isn't switched on yet. It switches on a few minutes after its first top-up.";
    case "CARD_NOT_READY":
      return "Your card isn't ready yet (still being made, closed or failed).";
    case "CARD_RETIRED":
      return "This card can't be topped up any more. Get a new card.";
    case "WALLET_NOT_SUPPORTED":
      return "This card can't be added to Apple Pay or Google Pay.";
    case "BAD_AMOUNT":
      return "That amount isn't allowed. Top-ups start at $9 ($10 for a card's first top-up).";
    case "PHONE_REQUIRED":
    case "BAD_PHONE":
      return "Enter your mobile number in international format, like +61412345678.";
    case "CARDHOLDER_REJECTED":
      return "The card issuer didn't accept that phone number. Check it and try again. Nothing was charged.";
    case "CARD_NOT_FOUND":
      return "Card not found.";
    case "ACCOUNT_PAUSED":
      return "Cards are paused right now. Please try again later.";
    case "PROVIDER_BUSY":
    case "RETRY_SHORTLY":
    case "UNAVAILABLE":
      return "The card system is busy for a moment. Try again in a minute.";
    case "ISSUE_FAILED":
    case "TOPUP_FAILED":
      return "That was refused right now. You weren't charged. Try again later.";
  }
  if (status === 402) return "Cards are paused: the sol.new card balance needs a top-up. Please try again later.";
  if (status === 409) return "Your card isn't ready or switched on yet. Try again in a few minutes.";
  if (status === 401 || status === 403) return "Cards are unavailable right now.";
  if (status === 503 || status === 502) return "The card system is busy for a moment. Try again in a minute.";
  return "Something went wrong with the card service. Please try again.";
}

// ---------------------------------------------------------------- mapping

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
function str(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

/** Map GET /cards/{id} (or a POST /cards card) to the browser view. Drops number/cvv. */
export function toCardView(
  raw: Record<string, unknown>,
  local?: { firstTopupDone?: boolean; lastTopupStatus?: string | null },
): CardView {
  const status = str(raw.status) ?? "unknown";
  return {
    id: String(raw.id ?? ""),
    status,
    last4: str(raw.last4),
    expiry: str(raw.expiry),
    balanceUsd: num(raw.balance_usd),
    balanceAsOf: str(raw.balance_as_of),
    frozen: raw.frozen === true || status === "frozen",
    activationPending: raw.activation_pending === true,
    firstTopupMinUsd: num(raw.first_topup_min_usd) ?? VIBED_FIRST_TOPUP_MIN_USD,
    firstTopupDone:
      !!local?.firstTopupDone ||
      (num(raw.balance_usd) ?? 0) > 0 ||
      (str(raw.last4) !== null && raw.activation_pending !== true),
    walletMethod: str(raw.wallet_method),
    lastTopupStatus: local?.lastTopupStatus ?? null,
  };
}

export function toTxns(raw: unknown): CardTxn[] {
  const list = (raw as { data?: unknown })?.data;
  if (!Array.isArray(list)) return [];
  return list.slice(0, 100).map((t: Record<string, unknown>, i) => ({
    id: String(t.id ?? i),
    description: String(t.description ?? "Card activity").slice(0, 80),
    amountUsd: num(t.amount_usd) ?? 0,
    status: String(t.status ?? ""),
    declineReason: str(t.decline_reason),
    date: str(t.date),
  }));
}

// ---------------------------------------------------------------- crypto (Web Crypto)

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacSha256Hex(secret: string, data: string | Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = typeof data === "string" ? enc.encode(data) : data;
  return toHex(await crypto.subtle.sign("HMAC", key, bytes as BufferSource));
}

/** Constant-time compare of two strings (length leak only). */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const n = Math.max(ab.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/** X-Vibed-Signature = hex HMAC-SHA256 of the raw body with the webhook secret. */
export async function verifyVibedSignature(
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!secret || !signature) return false;
  const given = signature.trim().toLowerCase().replace(/^sha256=/, "");
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return timingSafeEqualStr(given, expected);
}

// ---------------------------------------------------------------- card session

function b64url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string): string {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return atob(b + "=".repeat((4 - (b.length % 4)) % 4));
}

/**
 * Short-lived card session so polling doesn't ask for Face ID every 45 s.
 * Minted after one wallet-signature check; HMAC'd with a key derived from
 * the server-only VIBED_API_KEY. Token = b64url(json).hexsig
 */
export async function signCardSession(wallet: string, keyMaterial: string, nowMs = Date.now()): Promise<string> {
  const payload = b64url(JSON.stringify({ w: wallet, e: Math.floor(nowMs / 1000) + VIBED_SESSION_TTL_SEC }));
  const sig = await hmacSha256Hex("sol.new:vibed-session:v1:" + keyMaterial, payload);
  return payload + "." + sig;
}

export async function verifyCardSession(
  token: string | null | undefined,
  keyMaterial: string,
  nowMs = Date.now(),
): Promise<string | null> {
  if (!token || !keyMaterial) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await hmacSha256Hex("sol.new:vibed-session:v1:" + keyMaterial, payload);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const p = JSON.parse(unb64url(payload)) as { w?: unknown; e?: unknown };
    if (typeof p.w !== "string" || typeof p.e !== "number") return null;
    if (p.e * 1000 < nowMs) return null;
    return p.w;
  } catch {
    return null;
  }
}
