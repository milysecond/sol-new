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

async function poolCount(p: Pool, claimed: Set<string>): Promise<number> {
  if (p.db === "solnew") {
    const r = await db.execute(`SELECT COUNT(*) AS n FROM ground_keys WHERE ${p.where} AND ${BLOCK_SQL("public_key")}`);
    return Number(r.rows[0]?.n ?? 0);
  }
  const c = addressesDb();
  if (!c) return 0;
  const r = await c.execute(`SELECT ${p.keyCol} AS k FROM ${p.table} WHERE ${p.where} AND ${BLOCK_SQL(p.keyCol)}`);
  let n = 0;
  for (const row of r.rows) if (!claimed.has(String(row.k))) n++;
  return n;
}

/** Categories with at least one available address. */
export async function listCategories(): Promise<VanityCategory[]> {
  await ensure();
  await reconcileVanity();
  await reconcileClaims().catch(() => {});
  const claimed = await claimedSet().catch(() => new Set<string>());
  const out = await Promise.all(
    VANITY_POOLS.map(async (p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      available: await poolCount(p, claimed).catch(() => 0),
    })),
  );
  return out.filter((c) => c.available > 0);
}

/** Available public keys in one category (never secrets). */
export async function listVanityCategory(
  category: string,
  limit = 30,
  q = "",
): Promise<{ category: string; available: number; addresses: string[] }> {
  const p = VANITY_POOLS.find((x) => x.id === category) ?? VANITY_POOLS[0]!;
  await ensure();
  await reconcileVanity();
  await reconcileClaims().catch(() => {});
  const n = Math.min(Math.max(Math.floor(limit) || 30, 1), 60);
  const needle = q.replace(/[^1-9A-HJ-NP-Za-km-z]/g, "").slice(0, 20);
  const search = needle ? ` AND instr(${p.keyCol}, ?) > 0` : "";
  const claimed = p.db === "addresses" ? await claimedSet() : new Set<string>();
  const client = p.db === "solnew" ? db : addressesDb();
  if (!client) return { category: p.id, available: 0, addresses: [] };
  const where = `${p.where}${search} AND ${BLOCK_SQL(p.keyCol)}`;
  const args: string[] = needle ? [needle] : [];
  const rows = await client.execute({
    sql: `SELECT ${p.keyCol} AS k FROM ${p.table} WHERE ${where} ORDER BY id DESC LIMIT ?`,
    args: [...args, p.db === "addresses" ? n + claimed.size : n],
  });
  const addresses = rows.rows
    .map((r) => String(r.k))
    .filter((a) => isPubkey(a) && !hasBlockedSuffix(a) && !claimed.has(a))
    .slice(0, n);
  const available = await poolCount(p, claimed).catch(() => addresses.length);
  return { category: p.id, available, addresses };
}

function decodeSecret(raw: string): Uint8Array {
  const t = raw.trim();
  if (t.startsWith("[")) return Uint8Array.from(JSON.parse(t) as number[]);
  return bs58.decode(t);
}

async function findPoolFor(publicKey: string): Promise<{ pool: Pool; secret: string } | null> {
  const g = await db.execute({
    sql: "SELECT secret_key FROM ground_keys WHERE public_key = ? AND consumed = 0 AND prefix = 'NEW'",
    args: [publicKey],
  });
  if (g.rows.length) return { pool: VANITY_POOLS[0]!, secret: String(g.rows[0]!.secret_key) };
  const c = addressesDb();
  if (!c) return null;
  for (const p of VANITY_POOLS) {
    if (p.db !== "addresses") continue;
    const r = await c.execute({
      sql: `SELECT ${p.secretCol} AS s FROM ${p.table} WHERE ${p.keyCol} = ? AND ${p.where} LIMIT 1`,
      args: [publicKey],
    });
    if (r.rows.length) return { pool: p, secret: String(r.rows[0]!.s) };
  }
  return null;
}

/**
 * Reserve a vanity key from any category for a build. Returns its keypair (server-only).
 * Rejects blocked suffixes, keys already used on-chain, and keys claimed elsewhere.
 */
export async function reserveAnyVanity(
  publicKey: string,
  reservationId: string,
  isUsedOnChain: (pk: string) => Promise<boolean>,
): Promise<Keypair> {
  if (!isPubkey(publicKey)) throw new VanityUnavailableError();
  if (hasBlockedSuffix(publicKey)) throw new VanityUnavailableError("That address isn't available. Pick another one.");
  await ensure();
  const found = await findPoolFor(publicKey);
  if (!found) throw new VanityUnavailableError();
  if (await isUsedOnChain(publicKey).catch(() => true)) throw new VanityUnavailableError();

  if (found.pool.db === "solnew") {
    const kp = await reserveVanity(publicKey, reservationId);
    return kp;
  }
  await reconcileClaims();
  const ins = await db.execute({
    sql: `INSERT INTO create_vanity_claims (public_key, pool, reservation_id, status, reserved_at)
          VALUES (?, ?, ?, 'reserved', ?)
          ON CONFLICT(public_key) DO NOTHING
          RETURNING public_key`,
    args: [publicKey, found.pool.id, reservationId, Math.floor(Date.now() / 1000)],
  });
  if (!ins.rows.length) throw new VanityUnavailableError();
  let kp: Keypair;
  try {
    kp = Keypair.fromSecretKey(decodeSecret(found.secret));
  } catch {
    await releaseAnyVanity(reservationId);
    throw new Error("Vanity key unreadable");
  }
  if (kp.publicKey.toBase58() !== publicKey) {
    await releaseAnyVanity(reservationId);
    throw new Error("Vanity key mismatch");
  }
  return kp;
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
