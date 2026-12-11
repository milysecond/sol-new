/**
 * Atomic POAP claim reservation (audit P2-H5). The DB decides — before any
 * Helius mint — whether this wallet gets a slot, so concurrent claims can't
 * exceed max_claims or mint twice for one wallet.
 *
 * Takes the client as a parameter so tests can run it on in-memory libsql.
 */
import type { Client } from "@libsql/client";

type Exec = Pick<Client, "execute">;

/** A mint lock older than this is considered abandoned (crashed request). */
export const POAP_MINT_LOCK_SEC = 120;

export type ReserveResult = "reserved" | "already" | "full" | "missing";

/**
 * 1) INSERT OR IGNORE the (drop, wallet) row holding the mint lock — the
 *    UNIQUE(drop_code, wallet) constraint lets exactly one request win.
 * 2) Conditionally bump claim_count only while under max_claims; if that
 *    fails the drop is full, so the row is removed again.
 */
export async function reservePoapClaim(
  db: Exec,
  opts: { code: string; wallet: string; lat: number | null; lng: number | null; accuracyM: number | null },
): Promise<ReserveResult> {
  const ins = await db.execute({
    sql: `INSERT OR IGNORE INTO poap_claims
            (drop_code, wallet, claim_lat, claim_lng, claim_accuracy_m, mint_lock_at)
          SELECT ?, ?, ?, ?, ?, datetime('now')
          WHERE EXISTS (SELECT 1 FROM poap_drops WHERE code = ?)`,
    args: [opts.code, opts.wallet, opts.lat, opts.lng, opts.accuracyM, opts.code],
  });
  if (ins.rowsAffected !== 1) {
    const exists = await db.execute({
      sql: "SELECT 1 FROM poap_claims WHERE drop_code = ? AND wallet = ? LIMIT 1",
      args: [opts.code, opts.wallet],
    });
    return exists.rows.length ? "already" : "missing";
  }
  const bump = await db.execute({
    sql: `UPDATE poap_drops SET claim_count = claim_count + 1
          WHERE code = ? AND (max_claims IS NULL OR claim_count < max_claims)`,
    args: [opts.code],
  });
  if (bump.rowsAffected !== 1) {
    await db.execute({
      sql: "DELETE FROM poap_claims WHERE drop_code = ? AND wallet = ? AND asset_id IS NULL",
      args: [opts.code, opts.wallet],
    });
    return "full";
  }
  return "reserved";
}

/** Take the mint lock for an existing, not-yet-minted claim (retry path). */
export async function lockPoapMint(db: Exec, code: string, wallet: string): Promise<boolean> {
  const r = await db.execute({
    sql: `UPDATE poap_claims SET mint_lock_at = datetime('now')
          WHERE drop_code = ? AND wallet = ? AND asset_id IS NULL
            AND (mint_lock_at IS NULL OR mint_lock_at < datetime('now', ?))`,
    args: [code, wallet, `-${POAP_MINT_LOCK_SEC} seconds`],
  });
  return r.rowsAffected === 1;
}

export async function finishPoapMint(
  db: Exec,
  code: string,
  wallet: string,
  m: { assetId: string; signature: string; metadataUri: string },
): Promise<void> {
  await db.execute({
    sql: `UPDATE poap_claims SET asset_id = ?, mint_signature = ?, metadata_uri = ?, mint_lock_at = NULL
          WHERE drop_code = ? AND wallet = ?`,
    args: [m.assetId, m.signature, m.metadataUri, code, wallet],
  });
}

/** Mint failed: drop the lock so the wallet can retry later. */
export async function releasePoapMint(db: Exec, code: string, wallet: string): Promise<void> {
  await db.execute({
    sql: "UPDATE poap_claims SET mint_lock_at = NULL WHERE drop_code = ? AND wallet = ? AND asset_id IS NULL",
    args: [code, wallet],
  });
}
