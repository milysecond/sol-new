/**
 * Pre-ground vanity mint addresses (Turso `ground_keys`, shared with the
 * /token launch flows). Only public keys ever leave the server.
 *
 * Reservation lifecycle for /create (uses the existing consumed flag so the
 * launch flows' `consumed = 0` claims can never pick a reserved key):
 *   available          consumed = 0
 *   reserved by build  consumed = 1, consumed_by = 'create:<reservationId>'
 *   used (landed)      consumed = 1, consumed_by = 'create-used:<wallet>'
 * A reservation whose create_mints row is expired/failed/deleted is released;
 * one whose row landed becomes used. Reservations older than ~3 min are
 * resolved the same way the sponsored-mint slots are.
 */
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { db, initDb } from "@/lib/db";

export const VANITY_PREFIX = "NEW";
const RESERVED = "create:";
const USED = "create-used:";
/** Matches PENDING_TTL_SEC in limits.ts. */
const RESERVATION_TTL_SEC = 180;

let ready: Promise<void> | null = null;
async function ensure(): Promise<void> {
  ready ??= (async () => {
    await initDb();
    await db
      .execute(
        `CREATE TABLE IF NOT EXISTS create_mints (
          id TEXT PRIMARY KEY,
          wallet TEXT NOT NULL,
          ip_hash TEXT NOT NULL,
          mint TEXT,
          signature TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at INTEGER NOT NULL
        )`,
      )
      .catch(() => {});
    const cols = await db.execute("PRAGMA table_info(ground_keys)");
    if (!cols.rows.some((r) => r.name === "reserved_at")) {
      await db.execute("ALTER TABLE ground_keys ADD COLUMN reserved_at INTEGER").catch((e) => {
        if (!/duplicate column/i.test(String(e))) throw e;
      });
    }
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

/**
 * Settle stale /create reservations:
 *  - landed build → used forever
 *  - expired/failed/deleted build, or older than the TTL with no live row → back to the pool
 */
export async function reconcileVanity(): Promise<void> {
  await ensure();
  const cutoff = Math.floor(Date.now() / 1000) - RESERVATION_TTL_SEC;
  await db.batch(
    [
      {
        sql: `UPDATE ground_keys
              SET consumed_by = ? || COALESCE((SELECT wallet FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?)), 'unknown'),
                  reserved_at = NULL
              WHERE consumed = 1 AND consumed_by LIKE ?
                AND EXISTS (SELECT 1 FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?) AND m.status = 'landed')`,
        args: [USED, RESERVED.length + 1, `${RESERVED}%`, RESERVED.length + 1],
      },
      {
        sql: `UPDATE ground_keys SET consumed = 0, consumed_by = NULL, reserved_at = NULL
              WHERE consumed = 1 AND consumed_by LIKE ?
                AND (
                  EXISTS (SELECT 1 FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?) AND m.status IN ('expired', 'failed'))
                  OR (
                    (reserved_at IS NULL OR reserved_at <= ?)
                    AND NOT EXISTS (SELECT 1 FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?) AND m.status IN ('pending', 'landed'))
                  )
                )`,
        args: [`${RESERVED}%`, RESERVED.length + 1, cutoff, RESERVED.length + 1],
      },
    ],
    "write",
  );
}

const isPubkey = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Available vanity public keys only (never secrets). */
export async function listVanity(limit = 24, q = ""): Promise<{ prefix: string; available: number; addresses: string[] }> {
  await reconcileVanity();
  const n = Math.min(Math.max(Math.floor(limit) || 24, 1), 50);
  const needle = q.replace(/[^1-9A-HJ-NP-Za-km-z]/g, "").slice(0, 20);
  const where = `consumed = 0 AND prefix = ?${needle ? " AND instr(public_key, ?) > 0" : ""}`;
  const args: (string | number)[] = needle ? [VANITY_PREFIX, needle] : [VANITY_PREFIX];
  const [count, rows] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n FROM ground_keys WHERE ${where}`, args }),
    db.execute({
      sql: `SELECT public_key FROM ground_keys WHERE ${where} ORDER BY id DESC LIMIT ?`,
      args: [...args, n],
    }),
  ]);
  return {
    prefix: VANITY_PREFIX,
    available: Number(count.rows[0]?.n ?? 0),
    addresses: rows.rows.map((r) => String(r.public_key)).filter(isPubkey),
  };
}

export class VanityUnavailableError extends Error {
  constructor() {
    super("That address was just taken. Pick another one.");
    this.name = "VanityUnavailableError";
  }
}

/** Atomically reserve one specific vanity key for a build. Returns its keypair (server-only). */
export async function reserveVanity(publicKey: string, reservationId: string): Promise<Keypair> {
  if (!isPubkey(publicKey)) throw new VanityUnavailableError();
  await reconcileVanity();
  const r = await db.execute({
    sql: `UPDATE ground_keys SET consumed = 1, consumed_by = ?, reserved_at = ?
          WHERE public_key = ? AND consumed = 0
          RETURNING public_key, secret_key`,
    args: [`${RESERVED}${reservationId}`, Math.floor(Date.now() / 1000), publicKey],
  });
  if (!r.rows.length) throw new VanityUnavailableError();
  const kp = Keypair.fromSecretKey(bs58.decode(String(r.rows[0]!.secret_key)));
  if (kp.publicKey.toBase58() !== publicKey) {
    await releaseVanity(reservationId);
    throw new Error("Vanity key mismatch");
  }
  return kp;
}

/** Release whatever vanity key this build reserved (build failed before returning a tx). */
export async function releaseVanity(reservationId: string): Promise<void> {
  await db
    .execute({
      sql: `UPDATE ground_keys SET consumed = 0, consumed_by = NULL, reserved_at = NULL
            WHERE consumed = 1 AND consumed_by = ?`,
      args: [`${RESERVED}${reservationId}`],
    })
    .catch(() => {});
}
