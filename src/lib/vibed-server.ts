/**
 * Vibed Cards — server only. Holds VIBED_API_KEY (never sent to the browser),
 * the Turso card mapping and the card session cookie. See src/lib/vibed.ts.
 *
 * Stored per card: wallet (our user id = client_ref), card id, status, last4,
 * balance, activation_pending, frozen. Never the number, CVV or wallet links.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { envVar } from "@/lib/env-var";
import {
  VIBED_API_BASE,
  VIBED_SESSION_COOKIE,
  VIBED_SESSION_TTL_SEC,
  verifyCardSession,
  vibedErrorMessage,
} from "@/lib/vibed";

export const NO_STORE = { "Cache-Control": "no-store, private, max-age=0" } as const;

export function vibedApiKey(): string | undefined {
  return envVar("VIBED_API_KEY");
}
export function vibedWebhookSecret(): string | undefined {
  return envVar("VIBED_WEBHOOK_SECRET");
}
/** Both secrets present → cards on; otherwise the page shows "Cards coming soon". */
export function vibedEnabled(): boolean {
  return !!vibedApiKey() && !!vibedWebhookSecret();
}

export function jsonNoStore(body: unknown, status = 200, extra?: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...(extra ?? {}) } });
}

export function comingSoon() {
  return jsonNoStore({ error: "Cards coming soon", code: "COMING_SOON" }, 503);
}

export type VibedResult<T = Record<string, unknown>> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string | null; message: string; retryAfter?: string | null };

/** Call the Vibed API. Every POST carries an Idempotency-Key. Never logs bodies. */
export async function vibedFetch<T = Record<string, unknown>>(
  path: string,
  opts: { method?: "GET" | "POST"; body?: unknown; idempotencyKey?: string } = {},
): Promise<VibedResult<T>> {
  const key = vibedApiKey();
  if (!key) return { ok: false, status: 503, code: "COMING_SOON", message: "Cards coming soon" };
  const method = opts.method ?? "GET";
  if (method === "POST" && !opts.idempotencyKey) throw new Error("Idempotency-Key required on POST");
  const headers: Record<string, string> = { Authorization: "Bearer " + key, Accept: "application/json" };
  if (method === "POST") {
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = opts.idempotencyKey!;
  }
  let res: Response;
  try {
    res = await fetch(VIBED_API_BASE + path, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(opts.body ?? {}) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, status: 503, code: "UNAVAILABLE", message: vibedErrorMessage(503, "UNAVAILABLE") };
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const code = (data as { error?: { code?: string } } | null)?.error?.code ?? null;
    console.warn("[vibed]", method, path.replace(/\/cards\/[^/?]+/, "/cards/:id").replace(/\?.*$/, ""), res.status, code);
    return { ok: false, status: res.status, code, message: vibedErrorMessage(res.status, code), retryAfter: res.headers.get("retry-after") };
  }
  return { ok: true, status: res.status, data: (data ?? {}) as T };
}

export function vibedErrorResponse(r: Extract<VibedResult, { ok: false }>) {
  // Map upstream auth failures (our key) to 503 so the browser never sees "401" as its own problem.
  const status = r.status === 401 || r.status === 403 ? 503 : r.status;
  return jsonNoStore(
    { error: r.message, code: r.code },
    status,
    r.retryAfter ? { "Retry-After": r.retryAfter } : undefined,
  );
}

// ---------------------------------------------------------------- session cookie

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

export function sessionCookie(token: string, maxAge = VIBED_SESSION_TTL_SEC): string {
  return (
    VIBED_SESSION_COOKIE + "=" + encodeURIComponent(token) +
    "; Path=/api/vibed; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge
  );
}

/** Signed-in wallet from the card session cookie, or null. */
export async function sessionWallet(req: Request): Promise<string | null> {
  const key = vibedApiKey();
  if (!key) return null;
  return verifyCardSession(readCookie(req, VIBED_SESSION_COOKIE), key);
}

// ---------------------------------------------------------------- Turso mapping

export type CardRow = {
  card_id: string;
  wallet: string;
  status: string;
  last4: string | null;
  balance_usd: number | null;
  activation_pending: number;
  frozen: number;
  first_topup_min_usd: number | null;
  first_topup_at: number | null;
  last_topup_status: string | null;
  last_otp_at: number | null;
  created_at: number;
  updated_at: number;
};

let tablesReady: Promise<unknown> | null = null;
export function ensureVibedTables(): Promise<unknown> {
  tablesReady ??= db
    .batch([
      `CREATE TABLE IF NOT EXISTS vibed_cards (
        card_id TEXT PRIMARY KEY,
        wallet TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        last4 TEXT,
        balance_usd REAL,
        activation_pending INTEGER NOT NULL DEFAULT 0,
        frozen INTEGER NOT NULL DEFAULT 0,
        first_topup_min_usd REAL,
        first_topup_at INTEGER,
        last_topup_status TEXT,
        last_otp_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_vibed_cards_wallet ON vibed_cards(wallet)",
      `CREATE TABLE IF NOT EXISTS vibed_events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        received_at INTEGER NOT NULL
      )`,
    ])
    .catch((e) => {
      tablesReady = null;
      throw e;
    });
  return tablesReady;
}

const now = () => Math.floor(Date.now() / 1000);

/** The user's current card (newest that isn't failed/closed). */
export async function getUserCard(wallet: string): Promise<CardRow | null> {
  await ensureVibedTables();
  const r = await db.execute({
    sql: "SELECT * FROM vibed_cards WHERE wallet = ? AND status NOT IN ('failed','closed','cancelled') ORDER BY created_at DESC LIMIT 1",
    args: [wallet],
  });
  return (r.rows[0] as unknown as CardRow) ?? null;
}

export async function insertCard(wallet: string, card: Record<string, unknown>) {
  await ensureVibedTables();
  const t = now();
  await db.execute({
    sql: `INSERT INTO vibed_cards (card_id, wallet, status, first_topup_min_usd, activation_pending, created_at, updated_at)
          VALUES (?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(card_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    args: [
      String(card.id),
      wallet,
      String(card.status ?? "active"),
      typeof card.first_topup_min_usd === "number" ? card.first_topup_min_usd : 10,
      t,
      t,
    ],
  });
}

/** Refresh the cached fields from a GET /cards/{id} answer. Never stores number/cvv. */
export async function syncCard(cardId: string, live: Record<string, unknown>) {
  await ensureVibedTables();
  await db.execute({
    sql: `UPDATE vibed_cards SET status = ?, last4 = COALESCE(?, last4), balance_usd = COALESCE(?, balance_usd),
          activation_pending = ?, frozen = ?, updated_at = ? WHERE card_id = ?`,
    args: [
      String(live.status ?? "active"),
      typeof live.last4 === "string" ? live.last4 : null,
      typeof live.balance_usd === "number" ? live.balance_usd : null,
      live.activation_pending === true ? 1 : 0,
      live.frozen === true || live.status === "frozen" ? 1 : 0,
      now(),
      cardId,
    ],
  });
}

export async function updateCardFields(cardId: string, fields: Partial<Omit<CardRow, "card_id" | "wallet" | "created_at">>) {
  await ensureVibedTables();
  const keys = Object.keys(fields).filter((k) => /^[a-z_0-9]+$/.test(k));
  if (!keys.length) return;
  await db.execute({
    sql: "UPDATE vibed_cards SET " + keys.map((k) => k + " = ?").join(", ") + ", updated_at = ? WHERE card_id = ?",
    args: [...keys.map((k) => (fields as Record<string, string | number | null>)[k] ?? null), now(), cardId],
  });
}

export async function getCardById(cardId: string): Promise<CardRow | null> {
  await ensureVibedTables();
  const r = await db.execute({ sql: "SELECT * FROM vibed_cards WHERE card_id = ?", args: [cardId] });
  return (r.rows[0] as unknown as CardRow) ?? null;
}

/** Webhook de-dup: "new" | "done" (already handled). */
export async function beginEvent(id: string, type: string): Promise<"new" | "done"> {
  await ensureVibedTables();
  await db.execute({
    sql: "INSERT INTO vibed_events (id, type, done, received_at) VALUES (?, ?, 0, ?) ON CONFLICT(id) DO NOTHING",
    args: [id, type, now()],
  });
  const r = await db.execute({ sql: "SELECT done FROM vibed_events WHERE id = ?", args: [id] });
  return Number((r.rows[0] as unknown as { done?: number })?.done) === 1 ? "done" : "new";
}

export async function finishEvent(id: string) {
  await db.execute({ sql: "UPDATE vibed_events SET done = 1 WHERE id = ?", args: [id] });
}
