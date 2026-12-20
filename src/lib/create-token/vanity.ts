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
import { db, initDb, edgeFetch } from "@/lib/db";
import { createClient, type Client } from "@libsql/client/web";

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

export class VanityUnavailableError extends Error {
  constructor(message = "That address was just taken. Pick another one.") {
    super(message);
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

/* ───────────────────────── All categories ───────────────────────── */

/**
 * Pre-ground pools in the `solanaaddresses` Turso DB (Worker secret
 * TURSO_SOLANAADDRESSES_AUTH_TOKEN), plus sol.new's own NEW… pool.
 * Table/column names come only from this list, never from user input.
 */
type Pool = {
  id: string;
  label: string;
  db: "solnew" | "addresses";
  table: string;
  keyCol: string;
  secretCol: string;
  where: string;
  kind: "prefix" | "suffix";
  tag: string;
};

export const VANITY_POOLS: Pool[] = [
  { id: "NEW", label: "NEW…", db: "solnew", table: "ground_keys", keyCol: "public_key", secretCol: "secret_key", where: "consumed = 0 AND prefix = 'NEW'", kind: "prefix", tag: "NEW" },
  { id: "FA1R", label: "FA1R…", db: "solnew", table: "ground_keys", keyCol: "public_key", secretCol: "secret_key", where: "consumed = 0 AND prefix = 'FA1R'", kind: "prefix", tag: "FA1R" },
  { id: "CLAW", label: "CLAW…", db: "addresses", table: "keypairs", keyCol: "address", secretCol: "private_key", where: "prefix = 'claw'", kind: "prefix", tag: "CLAW" },
  { id: "XXXX", label: "XXXX…", db: "addresses", table: "keypairs", keyCol: "address", secretCol: "private_key", where: "prefix = 'xxxx'", kind: "prefix", tag: "XXXX" },
  { id: "MOLT", label: "MoLT…", db: "addresses", table: "keypairs", keyCol: "address", secretCol: "private_key", where: "prefix = 'molt'", kind: "prefix", tag: "MoLT" },
  { id: "HIT", label: "Hit…", db: "addresses", table: "hit_keypairs", keyCol: "public_key", secretCol: "private_key", where: "consumed = 0", kind: "prefix", tag: "Hit" },
  { id: "SZN", label: "…SZN", db: "addresses", table: "szn_keypairs", keyCol: "public_key", secretCol: "private_key", where: "consumed = 0", kind: "suffix", tag: "SZN" },
  { id: "STNK", label: "…STNK", db: "addresses", table: "stnk_keypairs", keyCol: "public_key", secretCol: "private_key", where: "consumed = 0", kind: "suffix", tag: "STNK" },
  { id: "meme", label: "…meme", db: "addresses", table: "meme_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "meme" },
  { id: "pons", label: "…pons", db: "addresses", table: "pons_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "pons" },
  { id: "new", label: "…new", db: "addresses", table: "new_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "new" },
  { id: "coin", label: "…coin", db: "addresses", table: "coin_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "coin" },
  { id: "token", label: "…token", db: "addresses", table: "token_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "token" },
  { id: "skr", label: "…skr", db: "addresses", table: "skr_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "skr" },
  { id: "seek", label: "…seek", db: "addresses", table: "seek_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "seek" },
  { id: "send", label: "…send", db: "addresses", table: "send_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "send" },
  { id: "pay", label: "…pay", db: "addresses", table: "pay_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "pay" },
  { id: "fomo", label: "…fomo", db: "addresses", table: "fomo_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "fomo" },
  { id: "buzz", label: "…buzz", db: "addresses", table: "buzz_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "buzz" },
  { id: "shit", label: "…shit", db: "addresses", table: "shit_keypairs", keyCol: "public_key", secretCol: "private_key", where: "consumed = 0", kind: "suffix", tag: "shit" },
  { id: "rip", label: "…rip", db: "addresses", table: "rip_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "rip" },
  { id: "wrap", label: "…wrap", db: "addresses", table: "wrap_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "wrap" },
  { id: "gib", label: "…gib", db: "addresses", table: "gib_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "gib" },
  { id: "ket", label: "…ket", db: "addresses", table: "ket_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "ket" },
  { id: "ore", label: "…ore", db: "addresses", table: "ore_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "ore" },
  { id: "rks", label: "…rks", db: "addresses", table: "rks_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "rks" },
  { id: "kora", label: "…kora", db: "addresses", table: "kora_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "kora" },
  { id: "geig", label: "…geig", db: "addresses", table: "geig_keypairs", keyCol: "public_key", secretCol: "private_key", where: "1 = 1", kind: "suffix", tag: "geig" },
];

/** Popular launchpad / project endings never offered or accepted (case-insensitive). */
export const BLOCKED_SUFFIXES = [
  "pump", "bonk", "moon", "bags", "boop", "jup", "ray", "fun", "met", "wen", "cook", "daos", "believe", "anon", "time", "dub", "pumpswap", "heaven", "sugar",
] as const;

/**
 * Vanity styles Sal removed from /create (11 Dec 2026): never listed and never
 * claimable, matched case-insensitively against the pool id (CLAW, MOLT, rks, …).
 */
export const REMOVED_VANITY_STYLES = ["rks", "claw", "molt", "geig", "kora"] as const;

export function isRemovedVanityStyle(id: string): boolean {
  const k = id.trim().toLowerCase();
  return (REMOVED_VANITY_STYLES as readonly string[]).includes(k);
}

export function hasBlockedSuffix(address: string): boolean {
  const a = address.toLowerCase();
  return BLOCKED_SUFFIXES.some((s) => a.endsWith(s));
}

const BLOCK_SQL = (col: string) => BLOCKED_SUFFIXES.map((s) => `lower(substr(${col}, -${s.length})) <> '${s}'`).join(" AND ");

let addrDb: Client | null = null;
function addressesDb(): Client | null {
  if (addrDb) return addrDb;
  const token = process.env.TURSO_SOLANAADDRESSES_AUTH_TOKEN?.trim();
  if (!token) return null;
  addrDb = createClient({
    url: (process.env.TURSO_SOLANAADDRESSES_URL?.trim() || "libsql://solanaaddresses-metasal1.aws-ap-northeast-1.turso.io").replace(
      /^libsql:\/\//,
      "https://",
    ),
    authToken: token,
    // Same native-fetch adapter as db.ts: without it libsql goes through
    // node-fetch/node:http and throws "Cannot read properties of null (reading 'has')".
    fetch: edgeFetch,
  });
  return addrDb;
}

let claimsReady: Promise<void> | null = null;
function ensureClaims(): Promise<void> {
  claimsReady ??= db
    .execute(
      `CREATE TABLE IF NOT EXISTS create_vanity_claims (
        public_key TEXT PRIMARY KEY,
        pool TEXT NOT NULL,
        reservation_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'reserved',
        reserved_at INTEGER NOT NULL
      )`,
    )
    .then(() => undefined)
    .catch((e) => {
      claimsReady = null;
      throw e;
    });
  return claimsReady;
}

/** Settle claims on addresses-DB keys (those pools have no reservation columns of their own). */
async function reconcileClaims(): Promise<void> {
  await ensureClaims();
  const cutoff = Math.floor(Date.now() / 1000) - RESERVATION_TTL_SEC;
  await db.batch(
    [
      `UPDATE create_vanity_claims SET status = 'used'
       WHERE status = 'reserved'
         AND EXISTS (SELECT 1 FROM create_mints m WHERE m.id = create_vanity_claims.reservation_id AND m.status = 'landed')`,
      {
        sql: `DELETE FROM create_vanity_claims
              WHERE status = 'reserved'
                AND (
                  EXISTS (SELECT 1 FROM create_mints m WHERE m.id = create_vanity_claims.reservation_id AND m.status IN ('expired', 'failed'))
                  OR (
                    reserved_at <= ?
                    AND NOT EXISTS (SELECT 1 FROM create_mints m WHERE m.id = create_vanity_claims.reservation_id AND m.status IN ('pending', 'landed'))
                  )
                )`,
        args: [cutoff],
      },
    ],
    "write",
  );
}

export type VanityCategory = { id: string; label: string; kind: "prefix" | "suffix"; available: number };

async function claimedSet(): Promise<Set<string>> {
  const r = await db.execute("SELECT public_key FROM create_vanity_claims");
  return new Set(r.rows.map((x) => String(x.public_key)));
}

async function claimedByPool(): Promise<Map<string, number>> {
  const r = await db.execute("SELECT pool, COUNT(*) AS n FROM create_vanity_claims GROUP BY pool");
  return new Map(r.rows.map((x) => [String(x.pool), Number(x.n)]));
}

/** Pools offered in the picker (removed styles excluded). */
function listedPools(): Pool[] {
  return VANITY_POOLS.filter((p) => !isRemovedVanityStyle(p.id));
}

/**
 * One UNION ALL statement counting every listed pool that lives in `which` DB.
 * Table / column names come only from VANITY_POOLS, never from user input.
 */
export function vanityCountSql(which: "solnew" | "addresses"): string {
  return listedPools()
    .filter((p) => p.db === which)
    .map(
      (p) =>
        `SELECT '${p.id.replace(/'/g, "''")}' AS pool, COUNT(*) AS n FROM ${p.table} WHERE ${p.where} AND ${BLOCK_SQL(p.keyCol)}`,
    )
    .join("\nUNION ALL\n");
}

const RECONCILE_MIN_INTERVAL_MS = 60_000;
let lastReconcileAt = 0;

/** Settle stale reservations (both pools). Safe to run in the background. */
export async function reconcileAllVanity(): Promise<void> {
  await ensure();
  await reconcileVanity();
  await reconcileClaims().catch(() => {});
}

/**
 * Throttled background cleanup for the read path: runs at most once a minute per
 * isolate and never blocks the response (uses ctx.waitUntil on Cloudflare).
 */
export function scheduleVanityReconcile(now = Date.now()): Promise<void> | null {
  if (now - lastReconcileAt < RECONCILE_MIN_INTERVAL_MS) return null;
  lastReconcileAt = now;
  return reconcileAllVanity().catch(() => {});
}

/**
 * Categories with at least one available address (labels + counts only, never addresses).
 * Read-only: stale-reservation cleanup runs in the background, and each database is
 * counted with a single UNION ALL query instead of one COUNT per pool.
 */
export async function listCategories(): Promise<VanityCategory[]> {
  await ensure();
  const claimedP = ensureClaims()
    .then(() => claimedByPool())
    .catch(() => new Map<string, number>());
  const solnewPools = listedPools().filter((p) => p.db === "solnew");
  const addrPools = listedPools().filter((p) => p.db === "addresses");
  const solnewP: Promise<Map<string, number>> = solnewPools.length
    ? db
        .execute(vanityCountSql("solnew"))
        .then((r) => new Map(r.rows.map((x) => [String(x.pool), Number(x.n ?? 0)])))
        .catch(() => new Map<string, number>())
    : Promise.resolve(new Map<string, number>());
  const c = addressesDb();
  const addrP: Promise<Map<string, number>> =
    c && addrPools.length
      ? c
          .execute(vanityCountSql("addresses"))
          .then((r) => new Map(r.rows.map((x) => [String(x.pool), Number(x.n ?? 0)])))
          .catch(() => new Map<string, number>())
      : Promise.resolve(new Map<string, number>());
  const [claimed, solnewCounts, addrCounts] = await Promise.all([claimedP, solnewP, addrP]);
  const out: VanityCategory[] = [];
  for (const p of listedPools()) {
    const raw = (p.db === "solnew" ? solnewCounts : addrCounts).get(p.id) ?? 0;
    // Addresses-DB keys stay in their table when claimed; claims are tracked in create_vanity_claims.
    const available = p.db === "solnew" ? raw : Math.max(0, raw - (claimed.get(p.id) ?? 0));
    if (available > 0) out.push({ id: p.id, label: p.label, kind: p.kind, available });
  }
  return out;
}

/**
 * Claim the next available key in a category for a build (server picks it; users
 * only choose the category). Returns its keypair (server-only).
 * Skips keys already used on-chain (marks them used) and keys claimed elsewhere.
 */
export async function reserveCategoryVanity(
  category: string,
  reservationId: string,
  isUsedOnChain: (pk: string) => Promise<boolean>,
): Promise<Keypair> {
  const p = VANITY_POOLS.find((x) => x.id === category);
  if (!p || isRemovedVanityStyle(p.id) || isRemovedVanityStyle(category)) {
    throw new VanityUnavailableError("That address style isn't available. Pick another one.");
  }
  await ensure();
  await reconcileVanity();
  const now = Math.floor(Date.now() / 1000);

  if (p.db === "solnew") {
    await reconcileClaims().catch(() => {});
    for (let attempt = 0; attempt < 8; attempt++) {
      const r = await db.execute({
        sql: `UPDATE ground_keys SET consumed = 1, consumed_by = ?, reserved_at = ?
              WHERE public_key = (
                SELECT public_key FROM ground_keys WHERE ${p.where} AND ${BLOCK_SQL("public_key")} ORDER BY id DESC LIMIT 1
              ) AND consumed = 0
              RETURNING public_key, secret_key`,
        args: [`${RESERVED}${reservationId}`, now],
      });
      if (!r.rows.length) break;
      const pk = String(r.rows[0]!.public_key);
      if (hasBlockedSuffix(pk) || (await isUsedOnChain(pk).catch(() => true))) {
        await db.execute({
          sql: "UPDATE ground_keys SET consumed_by = 'create-used:unavailable', reserved_at = NULL WHERE public_key = ? AND consumed_by = ?",
          args: [pk, `${RESERVED}${reservationId}`],
        });
        continue;
      }
      const kp = Keypair.fromSecretKey(decodeSecret(String(r.rows[0]!.secret_key)));
      if (kp.publicKey.toBase58() !== pk) {
        await releaseVanity(reservationId);
        throw new Error("Vanity key mismatch");
      }
      return kp;
    }
    throw new VanityUnavailableError("No addresses left in that style. Pick another one.");
  }

  const c = addressesDb();
  if (!c) throw new VanityUnavailableError("That address style isn't available. Pick another one.");
  await reconcileClaims();
  const claimed = await claimedSet();
  const rows = await c.execute(
    `SELECT ${p.keyCol} AS k, ${p.secretCol} AS s FROM ${p.table} WHERE ${p.where} AND ${BLOCK_SQL(p.keyCol)} ORDER BY id DESC LIMIT 400`,
  );
  let checked = 0;
  for (const row of rows.rows) {
    const pk = String(row.k);
    if (!isPubkey(pk) || hasBlockedSuffix(pk) || claimed.has(pk)) continue;
    if (checked++ >= 12) break;
    if (await isUsedOnChain(pk).catch(() => true)) {
      // Remember it so later builds skip it.
      await db
        .execute({
          sql: `INSERT INTO create_vanity_claims (public_key, pool, reservation_id, status, reserved_at)
                VALUES (?, ?, 'onchain', 'used', ?) ON CONFLICT(public_key) DO NOTHING`,
          args: [pk, p.id, now],
        })
        .catch(() => {});
      continue;
    }
    const ins = await db.execute({
      sql: `INSERT INTO create_vanity_claims (public_key, pool, reservation_id, status, reserved_at)
            VALUES (?, ?, ?, 'reserved', ?)
            ON CONFLICT(public_key) DO NOTHING
            RETURNING public_key`,
      args: [pk, p.id, reservationId, now],
    });
    if (!ins.rows.length) continue; // someone else claimed it first
    let kp: Keypair;
    try {
      kp = Keypair.fromSecretKey(decodeSecret(String(row.s)));
    } catch {
      await releaseAnyVanity(reservationId);
      throw new Error("Vanity key unreadable");
    }
    if (kp.publicKey.toBase58() !== pk) {
      await releaseAnyVanity(reservationId);
      throw new Error("Vanity key mismatch");
    }
    return kp;
  }
  throw new VanityUnavailableError("No addresses left in that style. Pick another one.");
}

function decodeSecret(raw: string): Uint8Array {
  const t = raw.trim();
  if (t.startsWith("[")) return Uint8Array.from(JSON.parse(t) as number[]);
  return bs58.decode(t);
}

/** Release any vanity reservation (either pool) held by this build. */
export async function releaseAnyVanity(reservationId: string): Promise<void> {
  await releaseVanity(reservationId);
  await db
    .execute({
      sql: "DELETE FROM create_vanity_claims WHERE reservation_id = ? AND status = 'reserved'",
      args: [reservationId],
    })
    .catch(() => {});
}

/** Permanently mark any vanity reservation (either pool) as used after on-chain confirmation. */
export async function markAnyVanityUsed(reservationId: string, wallet: string): Promise<void> {
  await db
    .execute({
      sql: `UPDATE ground_keys SET consumed_by = ?, reserved_at = NULL
            WHERE consumed = 1 AND consumed_by = ?`,
      args: [`${USED}${wallet}`, `${RESERVED}${reservationId}`],
    })
    .catch(() => {});
  await db
    .execute({
      sql: `UPDATE create_vanity_claims SET status = 'used'
            WHERE reservation_id = ? AND status = 'reserved'`,
      args: [reservationId],
    })
    .catch(() => {});
}

/**
 * Server-only: load the keypair reserved under reservationId by
 * reserveCategoryVanity (either pool). Returns null if not reserved.
 */
export async function loadReservedVanityKeypair(reservationId: string): Promise<Keypair | null> {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(reservationId)) return null;
  await ensure();
  const g = await db.execute({
    sql: "SELECT public_key, secret_key FROM ground_keys WHERE consumed = 1 AND consumed_by = ? LIMIT 1",
    args: [RESERVED + reservationId],
  });
  if (g.rows.length) {
    const kp = Keypair.fromSecretKey(decodeSecret(String(g.rows[0]!.secret_key)));
    return kp.publicKey.toBase58() === String(g.rows[0]!.public_key) ? kp : null;
  }
  await ensureClaims();
  const c = await db.execute({
    sql: "SELECT public_key, pool FROM create_vanity_claims WHERE reservation_id = ? AND status = 'reserved' LIMIT 1",
    args: [reservationId],
  });
  if (!c.rows.length) return null;
  const pk = String(c.rows[0]!.public_key);
  const pool = VANITY_POOLS.find((x) => x.id === String(c.rows[0]!.pool));
  const adb = addressesDb();
  if (!pool || pool.db !== "addresses" || !adb) return null;
  const r = await adb.execute({
    sql: "SELECT " + pool.secretCol + " AS s FROM " + pool.table + " WHERE " + pool.keyCol + " = ? LIMIT 1",
    args: [pk],
  });
  if (!r.rows.length) return null;
  const kp = Keypair.fromSecretKey(decodeSecret(String(r.rows[0]!.s)));
  return kp.publicKey.toBase58() === pk ? kp : null;
}
