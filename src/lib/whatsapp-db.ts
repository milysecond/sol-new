/**
 * Turso persistence for the sol.new WhatsApp Cloud API bot.
 *
 * Tables (created idempotently per isolate):
 * - whatsapp_users
 * - whatsapp_link_tokens
 * - whatsapp_processed_messages
 * - whatsapp_pending_actions
 * - whatsapp_launch_rate_limits
 */
import { db } from "@/lib/db";

export interface WhatsAppUserRow {
  phone: string;
  walletAddress: string | null;
  profileName: string | null;
  network: "mainnet" | "devnet";
  linkedAt: number | null;
  updatedAt: number;
}

export interface WhatsAppLinkTokenRow {
  token: string;
  phone: string;
  expiresAt: number;
  usedAt: number | null;
}

export interface WhatsAppPendingActionRow<T = Record<string, unknown>> {
  id: string;
  phone: string;
  kind: string;
  payload: T;
  expiresAt: number;
  consumedAt: number | null;
}

let tablesReady: Promise<void> | null = null;

export function ensureWhatsAppTables(): Promise<void> {
  tablesReady ??= (async () => {
    await db.batch([
      `CREATE TABLE IF NOT EXISTS whatsapp_users (
        phone TEXT PRIMARY KEY,
        wallet_address TEXT,
        profile_name TEXT,
        network TEXT DEFAULT 'mainnet',
        linked_at INTEGER,
        updated_at INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS whatsapp_link_tokens (
        token TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS whatsapp_processed_messages (
        message_id TEXT PRIMARY KEY,
        phone TEXT,
        received_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS whatsapp_pending_actions (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS whatsapp_launch_rate_limits (
        phone TEXT NOT NULL,
        day_key TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (phone, day_key)
      )`,
    ]);
  })().catch((e) => {
    tablesReady = null;
    throw e;
  });
  return tablesReady;
}

function randomToken(bytes = 18): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  let bin = "";
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Deduplicate inbound Meta webhook messages.
 * Returns true if this messageId is newly recorded; false if already seen.
 */
export async function markMessageProcessed(messageId: string, phone: string): Promise<boolean> {
  await ensureWhatsAppTables();
  const res = await db.execute({
    sql: `INSERT OR IGNORE INTO whatsapp_processed_messages (message_id, phone, received_at) VALUES (?, ?, ?)`,
    args: [messageId, phone, Date.now()],
  });
  return (res.rowsAffected ?? 0) > 0;
}

export async function getWhatsAppUser(phone: string): Promise<WhatsAppUserRow | null> {
  await ensureWhatsAppTables();
  const res = await db.execute({
    sql: `SELECT phone, wallet_address, profile_name, network, linked_at, updated_at FROM whatsapp_users WHERE phone = ? LIMIT 1`,
    args: [phone],
  });
  const row = res.rows[0];
  if (!row) return null;
  return {
    phone: String(row.phone),
    walletAddress: row.wallet_address ? String(row.wallet_address) : null,
    profileName: row.profile_name ? String(row.profile_name) : null,
    network: row.network === "devnet" ? "devnet" : "mainnet",
    linkedAt: row.linked_at != null ? Number(row.linked_at) : null,
    updatedAt: row.updated_at != null ? Number(row.updated_at) : Date.now(),
  };
}

export async function upsertWhatsAppUser(
  phone: string,
  patch: { walletAddress?: string | null; profileName?: string | null; network?: "mainnet" | "devnet" },
): Promise<void> {
  await ensureWhatsAppTables();
  const now = Date.now();
  const existing = await getWhatsAppUser(phone);
  const walletAddress =
    patch.walletAddress !== undefined ? patch.walletAddress : (existing?.walletAddress ?? null);
  const profileName =
    patch.profileName !== undefined ? patch.profileName : (existing?.profileName ?? null);
  const network = patch.network ?? existing?.network ?? "mainnet";
  const linkedAt =
    patch.walletAddress !== undefined
      ? patch.walletAddress
        ? now
        : null
      : (existing?.linkedAt ?? null);

  await db.execute({
    sql: `INSERT INTO whatsapp_users (phone, wallet_address, profile_name, network, linked_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(phone) DO UPDATE SET
            wallet_address = excluded.wallet_address,
            profile_name = excluded.profile_name,
            network = excluded.network,
            linked_at = excluded.linked_at,
            updated_at = excluded.updated_at`,
    args: [phone, walletAddress, profileName, network, linkedAt, now],
  });
}

export async function unlinkWhatsAppWallet(phone: string): Promise<void> {
  await upsertWhatsAppUser(phone, { walletAddress: null });
}

export async function createLinkToken(phone: string, ttlMs = 15 * 60_000): Promise<string> {
  await ensureWhatsAppTables();
  const token = randomToken(21);
  const expiresAt = Date.now() + ttlMs;
  await db.execute({
    sql: `INSERT INTO whatsapp_link_tokens (token, phone, expires_at, used_at) VALUES (?, ?, ?, NULL)`,
    args: [token, phone, expiresAt],
  });
  return token;
}

export async function getLinkToken(token: string): Promise<WhatsAppLinkTokenRow | null> {
  await ensureWhatsAppTables();
  const res = await db.execute({
    sql: `SELECT token, phone, expires_at, used_at FROM whatsapp_link_tokens WHERE token = ? LIMIT 1`,
    args: [token],
  });
  const row = res.rows[0];
  if (!row) return null;
  return {
    token: String(row.token),
    phone: String(row.phone),
    expiresAt: Number(row.expires_at),
    usedAt: row.used_at != null ? Number(row.used_at) : null,
  };
}

/**
 * Atomically mark a link token used and bind walletAddress to the token's phone.
 * Returns the bound phone on success, or null if invalid/expired/already used.
 */
export async function consumeLinkToken(token: string, walletAddress: string): Promise<string | null> {
  await ensureWhatsAppTables();
  const now = Date.now();
  const existing = await getLinkToken(token);
  if (!existing || existing.usedAt !== null || existing.expiresAt <= now) {
    return null;
  }

  const updateRes = await db.execute({
    sql: `UPDATE whatsapp_link_tokens SET used_at = ? WHERE token = ? AND used_at IS NULL AND expires_at > ?`,
    args: [now, token, now],
  });
  if ((updateRes.rowsAffected ?? 0) === 0) {
    return null;
  }

  await upsertWhatsAppUser(existing.phone, { walletAddress });
  return existing.phone;
}

export async function createPendingAction<T extends Record<string, unknown>>(
  phone: string,
  kind: string,
  payload: T,
  ttlMs = 10 * 60_000,
): Promise<string> {
  await ensureWhatsAppTables();
  const id = randomToken(12);
  const expiresAt = Date.now() + ttlMs;
  await db.execute({
    sql: `INSERT INTO whatsapp_pending_actions (id, phone, kind, payload_json, expires_at, consumed_at)
          VALUES (?, ?, ?, ?, ?, NULL)`,
    args: [id, phone, kind, JSON.stringify(payload), expiresAt],
  });
  return id;
}

export async function consumePendingAction<T = Record<string, unknown>>(
  id: string,
  phone: string,
): Promise<WhatsAppPendingActionRow<T> | null> {
  await ensureWhatsAppTables();
  const now = Date.now();
  const res = await db.execute({
    sql: `SELECT id, phone, kind, payload_json, expires_at, consumed_at
          FROM whatsapp_pending_actions
          WHERE id = ? AND phone = ? AND consumed_at IS NULL AND expires_at > ?
          LIMIT 1`,
    args: [id, phone, now],
  });
  const row = res.rows[0];
  if (!row) return null;

  const upd = await db.execute({
    sql: `UPDATE whatsapp_pending_actions SET consumed_at = ?
          WHERE id = ? AND phone = ? AND consumed_at IS NULL AND expires_at > ?`,
    args: [now, id, phone, now],
  });
  if ((upd.rowsAffected ?? 0) === 0) return null;

  let payload: T;
  try {
    payload = JSON.parse(String(row.payload_json)) as T;
  } catch {
    return null;
  }

  return {
    id: String(row.id),
    phone: String(row.phone),
    kind: String(row.kind),
    payload,
    expiresAt: Number(row.expires_at),
    consumedAt: now,
  };
}

export function utcDayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Atomically check and increment the per-phone UTC-day launch rate limit.
 */
export async function checkAndIncrementLaunchRateLimit(
  phone: string,
  maxPerDay = 2,
  now: Date = new Date(),
): Promise<{ allowed: boolean; count: number; remaining: number; limit: number; dayKey: string }> {
  await ensureWhatsAppTables();
  const dayKey = utcDayKey(now);

  await db.execute({
    sql: `INSERT OR IGNORE INTO whatsapp_launch_rate_limits (phone, day_key, count) VALUES (?, ?, 0)`,
    args: [phone, dayKey],
  });

  const upd = await db.execute({
    sql: `UPDATE whatsapp_launch_rate_limits
          SET count = count + 1
          WHERE phone = ? AND day_key = ? AND count < ?`,
    args: [phone, dayKey, maxPerDay],
  });

  const rowRes = await db.execute({
    sql: `SELECT count FROM whatsapp_launch_rate_limits WHERE phone = ? AND day_key = ? LIMIT 1`,
    args: [phone, dayKey],
  });
  const count = Number(rowRes.rows[0]?.count ?? maxPerDay);
  const allowed = (upd.rowsAffected ?? 0) > 0;

  return {
    allowed,
    count,
    remaining: Math.max(0, maxPerDay - count),
    limit: maxPerDay,
    dayKey,
  };
}

export async function decrementLaunchRateLimit(phone: string, dayKey: string): Promise<void> {
  await ensureWhatsAppTables();
  await db.execute({
    sql: `UPDATE whatsapp_launch_rate_limits
          SET count = CASE WHEN count > 0 THEN count - 1 ELSE 0 END
          WHERE phone = ? AND day_key = ?`,
    args: [phone, dayKey],
  });
}
