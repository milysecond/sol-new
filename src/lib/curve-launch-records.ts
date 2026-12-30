/**
 * Server-side records for Curve launches.
 *
 * /api/curve/build stores the launch metadata (name, symbol, description,
 * image, metadata URI) keyed by mint before the transaction is returned, so
 * the server can record and announce the launch once it lands on-chain even
 * when the browser never calls POST /api/token (closed tab, direct RPC
 * broadcast, scripted client).
 *
 * launch_announcements is the dedupe ledger: whoever claims a mint first
 * (browser callback, cron reconciliation, WhatsApp) sends the notifications;
 * everyone else skips. Only launches built after the cutoff are handled by
 * the server, so older launches (including the 31 Dec farmed ones) are never
 * backfilled or announced.
 */
import { db } from "@/lib/db";

export type CurveLaunchSource = "web" | "whatsapp";

export interface CurveLaunchRecord {
  mint: string;
  wallet: string;
  name: string;
  symbol: string;
  description: string | null;
  imageUrl: string | null;
  metadataUri: string | null;
  signature: string | null;
  selfFunded: boolean;
  source: CurveLaunchSource;
  builtAt: number;
}

let ready: Promise<void> | null = null;

export function ensureCurveLaunchRecordTables(): Promise<void> {
  ready ??= (async () => {
    await db.batch(
      [
        `CREATE TABLE IF NOT EXISTS curve_launch_records (
          mint TEXT PRIMARY KEY,
          wallet TEXT NOT NULL,
          name TEXT NOT NULL,
          symbol TEXT NOT NULL,
          description TEXT,
          image_url TEXT,
          metadata_uri TEXT,
          signature TEXT,
          self_funded INTEGER NOT NULL DEFAULT 0,
          source TEXT NOT NULL DEFAULT 'web',
          built_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_curve_launch_records_built ON curve_launch_records(built_at)`,
        `CREATE TABLE IF NOT EXISTS launch_announcements (
          mint TEXT PRIMARY KEY,
          state TEXT NOT NULL,
          source TEXT,
          claimed_at INTEGER NOT NULL,
          announced_at INTEGER,
          channel_ok INTEGER,
          log_ok INTEGER,
          error TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS launch_alert_state (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )`,
      ],
      "write",
    );
    // Cutoff = first time this code touches the DB after deploy. INSERT OR
    // IGNORE keeps the first value, so later calls never move it.
    await db.execute({
      sql: "INSERT OR IGNORE INTO launch_alert_state (key, value) VALUES ('curve_server_announce_after', ?)",
      args: [String(Math.floor(Date.now() / 1000))],
    });
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export async function curveAnnounceCutoff(): Promise<number> {
  await ensureCurveLaunchRecordTables();
  const r = await db.execute("SELECT value FROM launch_alert_state WHERE key = 'curve_server_announce_after'");
  const v = Number(r.rows[0]?.value);
  return Number.isFinite(v) && v > 0 ? v : Number.POSITIVE_INFINITY;
}

export async function saveCurveLaunchRecord(rec: {
  mint: string;
  wallet: string;
  name: string;
  symbol: string;
  description?: string | null;
  imageUrl?: string | null;
  metadataUri?: string | null;
  signature?: string | null;
  selfFunded?: boolean;
  source?: CurveLaunchSource;
}): Promise<void> {
  await ensureCurveLaunchRecordTables();
  await db.execute({
    sql: `INSERT INTO curve_launch_records
      (mint, wallet, name, symbol, description, image_url, metadata_uri, signature, self_funded, source, built_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(mint) DO UPDATE SET
        signature = COALESCE(excluded.signature, curve_launch_records.signature)`,
    args: [
      rec.mint,
      rec.wallet,
      rec.name,
      rec.symbol,
      rec.description ?? null,
      rec.imageUrl ?? null,
      rec.metadataUri ?? null,
      rec.signature || null,
      rec.selfFunded ? 1 : 0,
      rec.source ?? "web",
      Math.floor(Date.now() / 1000),
    ],
  });
}

function rowToRecord(row: Record<string, unknown>): CurveLaunchRecord {
  return {
    mint: String(row.mint),
    wallet: String(row.wallet),
    name: String(row.name),
    symbol: String(row.symbol),
    description: row.description == null ? null : String(row.description),
    imageUrl: row.image_url == null ? null : String(row.image_url),
    metadataUri: row.metadata_uri == null ? null : String(row.metadata_uri),
    signature: row.signature == null || row.signature === "" ? null : String(row.signature),
    selfFunded: Number(row.self_funded) === 1,
    source: row.source === "whatsapp" ? "whatsapp" : "web",
    builtAt: Number(row.built_at),
  };
}

export async function getCurveLaunchRecord(mint: string): Promise<CurveLaunchRecord | null> {
  await ensureCurveLaunchRecordTables();
  const r = await db.execute({ sql: "SELECT * FROM curve_launch_records WHERE mint = ? LIMIT 1", args: [mint] });
  const row = r.rows[0];
  return row ? rowToRecord(row as unknown as Record<string, unknown>) : null;
}

/** Records built at/after the cutoff that have not been announced yet. */
export async function listUnannouncedCurveLaunches(cutoff: number, limit = 40): Promise<CurveLaunchRecord[]> {
  await ensureCurveLaunchRecordTables();
  const r = await db.execute({
    sql: `SELECT r.* FROM curve_launch_records r
          LEFT JOIN launch_announcements a ON a.mint = r.mint
          WHERE r.built_at >= ? AND a.mint IS NULL
          ORDER BY r.built_at ASC LIMIT ?`,
    args: [cutoff, limit],
  });
  return r.rows.map((row) => rowToRecord(row as unknown as Record<string, unknown>));
}

/**
 * Atomically claim the right to announce a mint. Returns true for exactly one
 * caller; later callers get false.
 */
export async function claimLaunchAnnouncement(mint: string, source: string): Promise<boolean> {
  await ensureCurveLaunchRecordTables();
  const r = await db.execute({
    sql: `INSERT INTO launch_announcements (mint, state, source, claimed_at) VALUES (?, 'claimed', ?, ?)
          ON CONFLICT(mint) DO NOTHING`,
    args: [mint, source, Math.floor(Date.now() / 1000)],
  });
  return Number(r.rowsAffected ?? 0) > 0;
}

/** Mark a mint as already announced without sending (e.g. legacy browser post). */
export async function markLaunchAnnouncedElsewhere(mint: string, source: string): Promise<void> {
  await ensureCurveLaunchRecordTables();
  await db.execute({
    sql: `INSERT INTO launch_announcements (mint, state, source, claimed_at, announced_at) VALUES (?, 'announced', ?, ?, ?)
          ON CONFLICT(mint) DO NOTHING`,
    args: [mint, source, Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000)],
  });
}

export async function finishLaunchAnnouncement(
  mint: string,
  result: { channelOk: boolean; logOk: boolean; error?: string | null },
): Promise<void> {
  await db.execute({
    sql: `UPDATE launch_announcements SET state = ?, announced_at = ?, channel_ok = ?, log_ok = ?, error = ? WHERE mint = ?`,
    args: [
      result.channelOk || result.logOk ? "announced" : "failed",
      Math.floor(Date.now() / 1000),
      result.channelOk ? 1 : 0,
      result.logOk ? 1 : 0,
      result.error ?? null,
      mint,
    ],
  });
}

export async function tokenRowExists(mint: string): Promise<boolean> {
  const r = await db.execute({ sql: "SELECT 1 FROM tokens WHERE mint_address = ? LIMIT 1", args: [mint] });
  return r.rows.length > 0;
}

/** Insert the tokens row once per mint. Returns true if inserted. */
export async function saveTokenOnce(data: {
  wallet: string;
  name: string;
  symbol: string;
  description?: string | null;
  imageUrl?: string | null;
  metadataUri?: string | null;
  mint: string;
  network?: string;
}): Promise<boolean> {
  if (await tokenRowExists(data.mint)) return false;
  await db.execute({
    sql: `INSERT INTO tokens (wallet, name, symbol, supply, description, image_url, metadata_uri, mint_address, network)
          SELECT ?, ?, ?, '1000000000', ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM tokens WHERE mint_address = ?)`,
    args: [
      data.wallet,
      data.name,
      data.symbol,
      data.description ?? null,
      data.imageUrl ?? null,
      data.metadataUri ?? null,
      data.mint,
      data.network ?? "mainnet",
      data.mint,
    ],
  });
  return true;
}
