/**
 * Turso persistence for X (@handle) gifts and X OAuth 2.0 PKCE sessions.
 *
 * Security invariants:
 * - Atomic status transitions (funded -> claiming, funded -> refunding) prevent double-claims/refunds.
 * - enc_seed and enc_iv are wiped to '' immediately upon claimed or refunded.
 * - toPublicXGift() strips encSeed and encIv before any API response.
 */
import { db } from "@/lib/db";
import type { Network } from "@/lib/network";
import type { XGiftPublic, XGiftRow, XGiftStatus } from "@/lib/x-gifts";

const X_GIFTS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS x_gifts (
  id TEXT PRIMARY KEY,
  gift_pubkey TEXT NOT NULL UNIQUE,
  enc_seed TEXT NOT NULL,
  enc_iv TEXT NOT NULL,
  sender TEXT NOT NULL,
  recipient_handle TEXT NOT NULL,
  recipient_x_id TEXT,
  token TEXT NOT NULL,
  mint TEXT,
  decimals INTEGER NOT NULL DEFAULT 9,
  program_id TEXT,
  amount_base TEXT NOT NULL,
  message TEXT,
  network TEXT NOT NULL DEFAULT 'mainnet',
  status TEXT NOT NULL DEFAULT 'awaiting_funding',
  expires_at INTEGER NOT NULL,
  claimed_by TEXT,
  claim_sig TEXT,
  refund_sig TEXT,
  funding_sig TEXT,
  created_at INTEGER NOT NULL
)`;

const X_GIFTS_IDX_RECIPIENT =
  "CREATE INDEX IF NOT EXISTS idx_x_gifts_recipient_status ON x_gifts(recipient_handle, status)";
const X_GIFTS_IDX_SENDER =
  "CREATE INDEX IF NOT EXISTS idx_x_gifts_sender_created ON x_gifts(sender, created_at DESC)";

const X_OAUTH_SESSIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS x_oauth_sessions (
  state TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  gift_id TEXT,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
)`;

let schemaReady: Promise<void> | null = null;

export function ensureXGiftsSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await db.execute(X_GIFTS_TABLE_SQL);
    await db.execute(X_GIFTS_IDX_RECIPIENT);
    await db.execute(X_GIFTS_IDX_SENDER);
    await db.execute(X_OAUTH_SESSIONS_TABLE_SQL);
  })().catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

function rowToXGift(row: Record<string, unknown>): XGiftRow {
  return {
    id: String(row.id),
    giftPubkey: String(row.gift_pubkey),
    encSeed: String(row.enc_seed ?? ""),
    encIv: String(row.enc_iv ?? ""),
    sender: String(row.sender),
    recipientHandle: String(row.recipient_handle),
    recipientXId: row.recipient_x_id ? String(row.recipient_x_id) : null,
    token: String(row.token),
    mint: row.mint ? String(row.mint) : null,
    decimals: Number(row.decimals ?? 9),
    programId: row.program_id ? String(row.program_id) : null,
    amountBase: String(row.amount_base),
    message: row.message ? String(row.message) : null,
    network: (row.network === "devnet" ? "devnet" : "mainnet") as Network,
    status: String(row.status) as XGiftStatus,
    expiresAt: Number(row.expires_at),
    claimedBy: row.claimed_by ? String(row.claimed_by) : null,
    claimSig: row.claim_sig ? String(row.claim_sig) : null,
    refundSig: row.refund_sig ? String(row.refund_sig) : null,
    fundingSig: row.funding_sig ? String(row.funding_sig) : null,
    createdAt: Number(row.created_at),
  };
}

/** Strip encrypted escrow seed fields before returning to clients. */
export function toPublicXGift(row: XGiftRow): XGiftPublic {
  return {
    id: row.id,
    giftPubkey: row.giftPubkey,
    sender: row.sender,
    recipientHandle: row.recipientHandle,
    recipientXId: row.recipientXId,
    token: row.token,
    mint: row.mint,
    decimals: row.decimals,
    programId: row.programId,
    amountBase: row.amountBase,
    message: row.message,
    network: row.network,
    status: row.status,
    expiresAt: row.expiresAt,
    claimedBy: row.claimedBy,
    claimSig: row.claimSig,
    refundSig: row.refundSig,
    fundingSig: row.fundingSig,
    createdAt: row.createdAt,
  };
}

export async function insertXGift(input: {
  id: string;
  giftPubkey: string;
  encSeed: string;
  encIv: string;
  sender: string;
  recipientHandle: string;
  token: string;
  mint: string | null;
  decimals: number;
  programId: string | null;
  amountBase: string;
  message: string | null;
  network: Network;
  expiresAt: number;
  createdAt: number;
}): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: `INSERT INTO x_gifts (
      id, gift_pubkey, enc_seed, enc_iv, sender, recipient_handle, recipient_x_id,
      token, mint, decimals, program_id, amount_base, message, network,
      status, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'awaiting_funding', ?, ?)`,
    args: [
      input.id,
      input.giftPubkey,
      input.encSeed,
      input.encIv,
      input.sender,
      input.recipientHandle.toLowerCase(),
      input.token,
      input.mint,
      input.decimals,
      input.programId,
      input.amountBase,
      input.message,
      input.network,
      input.expiresAt,
      input.createdAt,
    ],
  });
}

export async function getXGiftById(id: string): Promise<XGiftRow | null> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: "SELECT * FROM x_gifts WHERE id = ? LIMIT 1",
    args: [id],
  });
  const row = res.rows[0] as Record<string, unknown> | undefined;
  return row ? rowToXGift(row) : null;
}

export async function markXGiftFunded(
  id: string,
  fundingSig: string | null,
): Promise<boolean> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: `UPDATE x_gifts
          SET status = 'funded', funding_sig = COALESCE(?, funding_sig)
          WHERE id = ? AND status = 'awaiting_funding'`,
    args: [fundingSig, id],
  });
  return (res.rowsAffected ?? 0) === 1;
}

/**
 * Bind recipient_x_id on first verified X login (if handle matches and not yet bound)
 * so handle renames cannot hijack the gift.
 */
export async function bindRecipientXIdIfUnset(
  id: string,
  recipientHandle: string,
  xId: string,
): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: `UPDATE x_gifts
          SET recipient_x_id = ?
          WHERE id = ? AND recipient_x_id IS NULL AND recipient_handle = ? AND status = 'funded'`,
    args: [xId, id, recipientHandle.toLowerCase()],
  });
}

/**
 * Atomically transition funded -> claiming and bind recipient_x_id.
 * Prevents concurrent double-claims and post-expiry claims.
 */
export async function lockXGiftForClaim(
  id: string,
  recipientXId: string,
  nowSec: number,
): Promise<boolean> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: `UPDATE x_gifts
          SET status = 'claiming',
              recipient_x_id = COALESCE(recipient_x_id, ?)
          WHERE id = ?
            AND status = 'funded'
            AND expires_at > ?
            AND (recipient_x_id IS NULL OR recipient_x_id = ?)`,
    args: [recipientXId, id, nowSec, recipientXId],
  });
  return (res.rowsAffected ?? 0) === 1;
}

export async function revertXGiftClaimLock(id: string): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: "UPDATE x_gifts SET status = 'funded' WHERE id = ? AND status = 'claiming'",
    args: [id],
  });
}

/** Mark gift claimed and permanently wipe encrypted escrow seed. */
export async function completeXGiftClaim(
  id: string,
  claimedBy: string,
  claimSig: string,
): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: `UPDATE x_gifts
          SET status = 'claimed',
              claimed_by = ?,
              claim_sig = ?,
              enc_seed = '',
              enc_iv = ''
          WHERE id = ? AND status = 'claiming'`,
    args: [claimedBy, claimSig, id],
  });
}

/** Atomically transition funded -> refunding only for the original sender after expiry. */
export async function lockXGiftForRefund(
  id: string,
  sender: string,
  nowSec: number,
): Promise<boolean> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: `UPDATE x_gifts
          SET status = 'refunding'
          WHERE id = ?
            AND sender = ?
            AND status = 'funded'
            AND expires_at <= ?`,
    args: [id, sender, nowSec],
  });
  return (res.rowsAffected ?? 0) === 1;
}

export async function revertXGiftRefundLock(id: string): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: "UPDATE x_gifts SET status = 'funded' WHERE id = ? AND status = 'refunding'",
    args: [id],
  });
}

/** Mark gift refunded and permanently wipe encrypted escrow seed. */
export async function completeXGiftRefund(
  id: string,
  refundSig: string,
): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: `UPDATE x_gifts
          SET status = 'refunded',
              refund_sig = ?,
              enc_seed = '',
              enc_iv = ''
          WHERE id = ? AND status = 'refunding'`,
    args: [refundSig, id],
  });
}

export async function listSentXGifts(
  sender: string,
  limit = 50,
): Promise<XGiftPublic[]> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: `SELECT * FROM x_gifts
          WHERE sender = ? AND status != 'canceled'
          ORDER BY created_at DESC
          LIMIT ?`,
    args: [sender, Math.min(Math.max(limit, 1), 100)],
  });
  return res.rows.map((r) => toPublicXGift(rowToXGift(r as Record<string, unknown>)));
}

export async function listPendingXGiftsForUser(
  username: string,
  xId: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<XGiftPublic[]> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: `SELECT * FROM x_gifts
          WHERE status = 'funded'
            AND expires_at > ?
            AND (recipient_x_id = ? OR (recipient_x_id IS NULL AND recipient_handle = ?))
          ORDER BY created_at DESC
          LIMIT 50`,
    args: [nowSec, xId, username.toLowerCase()],
  });
  return res.rows.map((r) => toPublicXGift(rowToXGift(r as Record<string, unknown>)));
}

export async function createXOAuthSession(input: {
  state: string;
  codeVerifier: string;
  giftId: string | null;
  expiresAt: number;
}): Promise<void> {
  await ensureXGiftsSchema();
  await db.execute({
    sql: `INSERT INTO x_oauth_sessions (state, code_verifier, gift_id, expires_at, used)
          VALUES (?, ?, ?, ?, 0)`,
    args: [input.state, input.codeVerifier, input.giftId, input.expiresAt],
  });
}

export async function consumeXOAuthSession(
  state: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<{ codeVerifier: string; giftId: string | null } | null> {
  await ensureXGiftsSchema();
  const update = await db.execute({
    sql: `UPDATE x_oauth_sessions
          SET used = 1
          WHERE state = ? AND used = 0 AND expires_at > ?`,
    args: [state, nowSec],
  });
  if ((update.rowsAffected ?? 0) !== 1) return null;
  const res = await db.execute({
    sql: "SELECT code_verifier, gift_id FROM x_oauth_sessions WHERE state = ? LIMIT 1",
    args: [state],
  });
  const row = res.rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    codeVerifier: String(row.code_verifier),
    giftId: row.gift_id ? String(row.gift_id) : null,
  };
}

/**
 * Atomically cancel an unfunded draft: awaiting_funding -> canceled, wiping the
 * encrypted escrow seed. Callers MUST verify on-chain that no funds arrived first.
 */
export async function cancelAwaitingXGift(id: string, sender: string): Promise<boolean> {
  await ensureXGiftsSchema();
  const res = await db.execute({
    sql: `UPDATE x_gifts
          SET status = 'canceled', enc_seed = '', enc_iv = ''
          WHERE id = ? AND sender = ? AND status = 'awaiting_funding'`,
    args: [id, sender],
  });
  return (res.rowsAffected ?? 0) === 1;
}
