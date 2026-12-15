/**
 * Durable (Turso) limits for sponsored /create mints.
 *
 * Each build reserves a row up front (insert-then-count, so concurrent builds
 * can't both slip through). The row carries the tx signature — the dev wallet
 * is fee payer, so signature[0] is known before the user signs. A row counts
 * while it may still land (younger than the blockhash lifetime) or once it has
 * landed; expired builds (user cancelled Face ID, tx never sent) free the slot.
 */
import { createHash } from "node:crypto";
import type { Connection } from "@solana/web3.js";
import { db } from "@/lib/db";

export const MINT_LIMITS = {
  walletTotal: 3,
  ipDay: 3,
  globalHour: 10,
  globalDay: 30,
} as const;

/**
 * Sponsored /curve launches (~0.0154 SOL each): same shape as /create, own
 * table so each product has its own budget. Worst case ≈ 30 × 0.016 ≈ 0.48 SOL/day.
 */
export const CURVE_LIMITS = {
  walletTotal: 3,
  ipDay: 3,
  globalHour: 10,
  globalDay: 30,
} as const;

export type SponsoredKind = "create" | "curve";
const TABLE: Record<SponsoredKind, string> = { create: "create_mints", curve: "curve_launches" };
const LIMITS: Record<SponsoredKind, typeof MINT_LIMITS> = { create: MINT_LIMITS, curve: CURVE_LIMITS };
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
  ready[kind] ??= db
    .batch(
      [
        `CREATE TABLE IF NOT EXISTS ${t} (
          id TEXT PRIMARY KEY,
          wallet TEXT NOT NULL,
          ip_hash TEXT NOT NULL,
          mint TEXT,
          signature TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_${t}_wallet ON ${t}(wallet)`,
        `CREATE INDEX IF NOT EXISTS idx_${t}_created ON ${t}(created_at)`,
      ],
      "write",
    )
    .then(() => undefined)
    .catch((e) => {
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
    sql: `SELECT id, signature FROM ${t}
          WHERE status = 'pending' AND created_at <= ? AND created_at > ?
          ORDER BY created_at DESC LIMIT 200`,
    args: [nowSec - PENDING_TTL_SEC, nowSec - 30 * 86_400],
  });
  if (!res.rows.length) return;
  const withSig = res.rows.filter((r) => typeof r.signature === "string" && r.signature);
  const noSig = res.rows.filter((r) => !r.signature).map((r) => String(r.id));
  const updates: { sql: string; args: string[] }[] = noSig.map((id) => ({
    sql: `UPDATE ${t} SET status = 'expired' WHERE id = ?`,
    args: [id],
  }));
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
 * Reserve one sponsored mint for this wallet/IP. Returns the reservation id.
 * Throws MintLimitError(429) when over a limit, (503) when the DB or RPC is
 * unavailable (fail closed — never spend dev SOL without limits).
 */
export async function reserveMint(opts: { wallet: string; ip: string; conn: Connection; kind?: SponsoredKind }): Promise<string> {
  const kind = opts.kind ?? "create";
  const t = TABLE[kind];
  const L = LIMITS[kind];
  const nowSec = Math.floor(Date.now() / 1000);
  const id = crypto.randomUUID();
  const ipHash = hashIp(opts.ip || "no-cf-ip");
  let counts: Record<string, number>;
  try {
    await ensureTable(kind);
    await resolvePending(opts.conn, nowSec, kind);
    await db.execute({
      sql: `INSERT INTO ${t} (id, wallet, ip_hash, status, created_at) VALUES (?, ?, ?, 'pending', ?)`,
      args: [id, opts.wallet, ipHash, nowSec],
    });
    const live = `(status = 'landed' OR (status = 'pending' AND created_at > ${nowSec - PENDING_TTL_SEC}) OR id = ?)`;
    const r = await db.execute({
      sql: `SELECT
        SUM(CASE WHEN wallet = ? THEN 1 ELSE 0 END) AS wallet_total,
        SUM(CASE WHEN ip_hash = ? AND created_at > ? THEN 1 ELSE 0 END) AS ip_day,
        SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END) AS global_hour,
        SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END) AS global_day
        FROM ${t} WHERE ${live}`,
      args: [opts.wallet, ipHash, nowSec - 86_400, nowSec - 3600, nowSec - 86_400, id],
    });
    const row = r.rows[0] ?? {};
    counts = Object.fromEntries(
      ["wallet_total", "ip_day", "global_hour", "global_day"].map((k) => [k, Number(row[k] ?? 0)]),
    );
  } catch {
    await releaseMint(id, kind);
    throw new MintLimitError("Free launches are temporarily unavailable. Try again in a minute.", 503);
  }
  let msg: string | null = null;
  if (counts.wallet_total! > L.walletTotal) msg = `This wallet has used all ${L.walletTotal} ${NOUN[kind]}.`;
  else if (counts.ip_day! > L.ipDay) msg = "Daily free-launch limit reached on this network. Try again tomorrow.";
  else if (counts.global_hour! > L.globalHour || counts.global_day! > L.globalDay) {
    msg = "Free launches are busy right now. Try again later.";
  }
  if (msg) {
    await releaseMint(id, kind);
    throw new MintLimitError(msg, 429);
  }
  return id;
}

export async function attachMintTx(id: string, mint: string, signature: string, kind: SponsoredKind = "create"): Promise<void> {
  await db.execute({
    sql: `UPDATE ${TABLE[kind]} SET mint = ?, signature = ? WHERE id = ?`,
    args: [mint, signature, id],
  });
}

/** Drop a reservation that never produced a tx. */
export async function releaseMint(id: string, kind: SponsoredKind = "create"): Promise<void> {
  await db.execute({ sql: `DELETE FROM ${TABLE[kind]} WHERE id = ?`, args: [id] }).catch(() => {});
}
