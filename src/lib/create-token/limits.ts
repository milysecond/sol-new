/**
 * Durable (Turso) limits for sponsored /create mints and /curve launches.
 *
 * Each sponsored build reserves a row up front (insert-then-count, so concurrent
 * builds can't both slip through). The row carries the tx signature — the dev
 * wallet is fee payer, so signature[0] is known before the user signs. A row
 * counts while it may still land (younger than the blockhash lifetime) or once
 * it has landed; expired builds (user cancelled Face ID, tx never sent) free
 * the slot.
 *
 * Self-funded builds (user pays rent when devWk hits its reserve floor, or when
 * the global daily free-launch quota of FREE_DAILY_LIMIT per UTC day is used up)
 * are recorded with self_funded = 1 so vanity reservations still settle cleanly,
 * without ever checking or consuming free-launch quotas.
 *
 * Daily free quota: FREE_DAILY_LIMIT (24) sponsored launches per UTC day
 * (00:00 UTC reset), shared by Curve and Flat. The sponsored reservation is
 * inserted first, then today's sponsored rows across BOTH tables are counted
 * (insert-then-count). If this reservation would be number 25+, it is flipped to
 * self_funded = 1 and the caller builds a self-funded launch instead.
 */
import { createHash } from "node:crypto";
import { PublicKey, type Connection } from "@solana/web3.js";
import { db } from "@/lib/db";
import { FREE_DAILY_LIMIT, utcDayStartSec } from "@/lib/self-funded-launch";

export const MINT_LIMITS = {
  walletTotal: 3,
  ipDay: 3,
  globalHour: 24,
  globalDay: 24,
} as const;

/**
 * Sponsored /curve launches (~0.0154 SOL each): same shape as /create, own
 * table so each product has its own budget. Capped by the shared 24/UTC-day free quota (FREE_DAILY_LIMIT).
 */
export const CURVE_LIMITS = {
  walletTotal: 3,
  ipDay: 3,
  globalHour: 24,
  globalDay: 24,
} as const;

export type SponsoredKind = "create" | "curve";
const TABLE: Record<SponsoredKind, string> = { create: "create_mints", curve: "curve_launches" };
const LIMITS: Record<SponsoredKind, typeof MINT_LIMITS> = { create: MINT_LIMITS, curve: CURVE_LIMITS };
/** The 24/UTC-day free quota is Curve-only: Flat is always self-funded. */
const FREE_QUOTA_KINDS: SponsoredKind[] = ["curve"];
const NOUN: Record<SponsoredKind, string> = { create: "free token creations", curve: "free curve launches" };

/** Legacy blockhashes live ~60–90 s; anything older that hasn't landed is dead. */
const PENDING_TTL_SEC = 180;

export class MintLimitError extends Error {
  status: number;
  constructor(message: string, status = 429) {
    super(message);
    this.name = "MintLimitError";
    this.status = status;
  }
}

const ready: Partial<Record<SponsoredKind, Promise<void>>> = {};
function ensureTable(kind: SponsoredKind): Promise<void> {
  const t = TABLE[kind];
  ready[kind] ??= (async () => {
    await db.batch(
      [
        `CREATE TABLE IF NOT EXISTS ${t} (
          id TEXT PRIMARY KEY,
          wallet TEXT NOT NULL,
          ip_hash TEXT NOT NULL,
          mint TEXT,
          signature TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          self_funded INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_${t}_wallet ON ${t}(wallet)`,
        `CREATE INDEX IF NOT EXISTS idx_${t}_created ON ${t}(created_at)`,
      ],
      "write",
    );
    const cols = await db.execute(`PRAGMA table_info(${t})`);
    if (!cols.rows.some((r) => r.name === "self_funded")) {
      await db.execute(`ALTER TABLE ${t} ADD COLUMN self_funded INTEGER NOT NULL DEFAULT 0`).catch((e) => {
        if (!/duplicate column/i.test(String(e))) throw e;
      });
    }
  })().catch((e) => {
    delete ready[kind];
    throw e;
  });
  return ready[kind]!;
}

export function hashIp(ip: string): string {
  return createHash("sha256").update(`create|${ip}`).digest("hex").slice(0, 40);
}

/** Mark stale pending rows as landed / expired using on-chain status. */
async function resolvePending(conn: Connection, nowSec: number, kind: SponsoredKind): Promise<void> {
  const t = TABLE[kind];
  const res = await db.execute({
    sql: `SELECT id, signature, mint FROM ${t}
          WHERE status = 'pending' AND created_at <= ? AND created_at > ?
          ORDER BY created_at DESC LIMIT 200`,
    args: [nowSec - PENDING_TTL_SEC, nowSec - 30 * 86_400],
  });
  if (!res.rows.length) return;
  const withSig = res.rows.filter((r) => typeof r.signature === "string" && r.signature);
  // Self-funded builds (creator is fee payer) have no signature until the creator
  // signs, so settle them by whether the prepared mint account exists on-chain.
  const noSigRows = res.rows.filter((r) => !(typeof r.signature === "string" && r.signature));
  const noSigNoMint = noSigRows.filter((r) => !(typeof r.mint === "string" && r.mint)).map((r) => String(r.id));
  const noSigMint = noSigRows.filter((r) => typeof r.mint === "string" && r.mint);
  const updates: { sql: string; args: string[] }[] = noSigNoMint.map((id) => ({
    sql: `UPDATE ${t} SET status = 'expired' WHERE id = ?`,
    args: [id],
  }));
  if (noSigMint.length) {
    try {
      const infos = await conn.getMultipleAccountsInfo(
        noSigMint.map((r) => new PublicKey(String(r.mint))),
        "confirmed",
      );
      infos.forEach((info, i) => {
        updates.push({
          sql: `UPDATE ${t} SET status = ? WHERE id = ?`,
          args: [info ? "landed" : "expired", String(noSigMint[i]!.id)],
        });
      });
    } catch {
      /* leave pending; retried on the next reservation */
    }
  }
  if (withSig.length) {
    const sigs = withSig.map((r) => String(r.signature));
    const st = await conn.getSignatureStatuses(sigs, { searchTransactionHistory: true });
    st.value.forEach((s, i) => {
      const landed = s && !s.err && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized");
      updates.push({
        sql: `UPDATE ${t} SET status = ? WHERE id = ?`,
        args: [landed ? "landed" : s?.err ? "failed" : "expired", String(withSig[i]!.id)],
      });
    });
  }
  if (updates.length) await db.batch(updates, "write");
  // Settle vanity reservations tied to these builds (landed → used, else released).
  const { reconcileVanity } = await import("@/lib/create-token/vanity");
  await reconcileVanity().catch(() => {});
}

/**
 * Sponsored (self_funded = 0) Curve launches so far in the current UTC day
 * (Curve-only quota; Flat is never sponsored)
 * that are landed, or still-pending and younger than the blockhash lifetime.
 * Optionally always include reservation includeId (the row being decided).
 */
export async function countSponsoredFreeToday(opts: {
  conn?: Connection;
  includeId?: string;
  nowSec?: number;
} = {}): Promise<number> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const dayStart = utcDayStartSec(nowSec * 1000);
  let total = 0;
  for (const kind of FREE_QUOTA_KINDS) {
    const t = TABLE[kind];
    await ensureTable(kind);
    if (opts.conn) await resolvePending(opts.conn, nowSec, kind).catch(() => {});
    const r = await db.execute({
      sql: `SELECT COUNT(*) AS n FROM ${t}
            WHERE COALESCE(self_funded, 0) = 0 AND created_at >= ?
              AND (status = 'landed' OR (status = 'pending' AND created_at > ?) OR id = ?)`,
      args: [dayStart, nowSec - PENDING_TTL_SEC, opts.includeId ?? ""],
    });
    total += Number(r.rows[0]?.n ?? 0);
  }
  return total;
}

export type MintReservation = {
  id: string;
  /** True when this build must be self-funded because today's 24 free launches are used. */
  dailyLimitReached: boolean;
};

/**
 * Reserve one mint slot for this wallet/IP. Returns the reservation id.
 * - Sponsored builds (selfFunded = false): enforces wallet/IP/global quotas and
 *   fails closed (503) if DB/RPC is unavailable so dev SOL is never spent unchecked.
 * - Self-funded builds (selfFunded = true): records the row with self_funded = 1
 *   for vanity reconciliation without consuming or checking free-launch quotas.
 */
export async function reserveMint(opts: {
  wallet: string;
  ip: string;
  conn: Connection;
  kind?: SponsoredKind;
  selfFunded?: boolean;
}): Promise<MintReservation> {
  const kind = opts.kind ?? "create";
  // Flat is never sponsored: always record Flat builds as self-funded.
  const selfFunded = opts.selfFunded === true || kind === "create";
  const t = TABLE[kind];
  const L = LIMITS[kind];
  const nowSec = Math.floor(Date.now() / 1000);
  const id = crypto.randomUUID();
  const ipHash = hashIp(opts.ip || "no-cf-ip");

  if (selfFunded) {
    try {
      await ensureTable(kind);
      await resolvePending(opts.conn, nowSec, kind).catch(() => {});
      await db.execute({
        sql: `INSERT INTO ${t} (id, wallet, ip_hash, status, self_funded, created_at) VALUES (?, ?, ?, 'pending', 1, ?)`,
        args: [id, opts.wallet, ipHash, nowSec],
      });
    } catch {
      /* Self-funded launches spend zero dev SOL — never hard-block if Turso is briefly unavailable. */
    }
    return { id, dailyLimitReached: false };
  }

  let counts: Record<string, number>;
  try {
    await ensureTable(kind);
    await resolvePending(opts.conn, nowSec, kind);
    await db.execute({
      sql: `INSERT INTO ${t} (id, wallet, ip_hash, status, self_funded, created_at) VALUES (?, ?, ?, 'pending', 0, ?)`,
      args: [id, opts.wallet, ipHash, nowSec],
    });
    const live = `COALESCE(self_funded, 0) = 0 AND (status = 'landed' OR (status = 'pending' AND created_at > ${nowSec - PENDING_TTL_SEC}) OR id = ?)`;
    const r = await db.execute({
      sql: `SELECT
        SUM(CASE WHEN wallet = ? THEN 1 ELSE 0 END) AS wallet_total,
        SUM(CASE WHEN ip_hash = ? AND created_at > ? THEN 1 ELSE 0 END) AS ip_day,
        SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END) AS global_hour
        FROM ${t} WHERE ${live}`,
      args: [opts.wallet, ipHash, nowSec - 86_400, nowSec - 3600, id],
    });
    const row = r.rows[0] ?? {};
    counts = Object.fromEntries(
      ["wallet_total", "ip_day", "global_hour", "global_day"].map((k) => [k, Number(row[k] ?? 0)]),
    );
  } catch {
    await releaseMint(id, kind);
    throw new MintLimitError("Free launches are temporarily unavailable. Try again in a minute.", 503);
  }
  // Global daily free quota (24 per UTC day, Curve only).
  let usedToday: number;
  try {
    usedToday = await countSponsoredFreeToday({ includeId: id, nowSec });
  } catch {
    await releaseMint(id, kind);
    throw new MintLimitError("Free launches are temporarily unavailable. Try again in a minute.", 503);
  }
  if (usedToday > FREE_DAILY_LIMIT) {
    // Today's free launches are used up: keep the row for vanity reconciliation,
    // but mark it self-funded so it never consumes the free quota.
    try {
      await db.execute({ sql: `UPDATE ${t} SET self_funded = 1 WHERE id = ?`, args: [id] });
    } catch {
      await releaseMint(id, kind);
      throw new MintLimitError("Free launches are temporarily unavailable. Try again in a minute.", 503);
    }
    return { id, dailyLimitReached: true };
  }
  let msg: string | null = null;
  if (counts.wallet_total! > L.walletTotal) msg = `This wallet has used all ${L.walletTotal} ${NOUN[kind]}.`;
  else if (counts.ip_day! > L.ipDay) msg = "Daily free-launch limit reached on this network. Try again tomorrow.";
  else if (counts.global_hour! > L.globalHour) {
    msg = "Free launches are busy right now. Try again later.";
  }
  if (msg) {
    await releaseMint(id, kind);
    throw new MintLimitError(msg, 429);
  }
  return { id, dailyLimitReached: false };
}

export async function attachMintTx(id: string, mint: string, signature: string, kind: SponsoredKind = "create"): Promise<void> {
  await db
    .execute({
      sql: `UPDATE ${TABLE[kind]} SET mint = ?, signature = ? WHERE id = ?`,
      args: [mint, signature, id],
    })
    .catch(() => {});
}

/** Drop a reservation that never produced a tx. */
export async function releaseMint(id: string, kind: SponsoredKind = "create"): Promise<void> {
  await db.execute({ sql: `DELETE FROM ${TABLE[kind]} WHERE id = ?`, args: [id] }).catch(() => {});
}
