/**
 * Server-side verification + replay protection for the $1 Fair launch fee.
 */
import { Connection } from "@solana/web3.js";
import bs58 from "bs58";
import { db } from "@/lib/db";
import {
  FAIR_LAUNCH_FEE_MAX_AGE_SECS,
  FAIR_LAUNCH_FEE_RECIPIENT,
  fairLaunchFeeMinAcceptedLamports,
} from "@/lib/fair-launch-fee";

export const FAIR_LAUNCH_FEE_PAYMENTS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS fair_launch_fee_payments (
  signature TEXT PRIMARY KEY,
  creator TEXT NOT NULL,
  network TEXT NOT NULL,
  lamports INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved',
  mint TEXT,
  created_at INTEGER NOT NULL
)`;

let tableReady: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  tableReady ??= db
    .execute(FAIR_LAUNCH_FEE_PAYMENTS_TABLE_SQL)
    .then(() => undefined)
    .catch((e) => {
      tableReady = null;
      throw e;
    });
  return tableReady;
}

export class FairFeeError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 402, code = "fee_required") {
    super(message);
    this.name = "FairFeeError";
    this.status = status;
    this.code = code;
  }
}

/** Minimal shape of a parsed transaction we need (subset of ParsedTransactionWithMeta). */
export interface FairFeeTxView {
  slot?: number;
  blockTime?: number | null;
  meta: {
    err: unknown;
    preBalances: number[];
    postBalances: number[];
    innerInstructions?: Array<{ instructions: unknown[] }> | null;
  } | null;
  transaction: {
    message: {
      accountKeys: Array<{ pubkey: { toBase58(): string } | string; signer: boolean }>;
      instructions: unknown[];
    };
  };
}

export interface FairFeeCheckInput {
  tx: FairFeeTxView | null;
  creator: string;
  recipient?: string;
  minLamports: number;
  nowSec?: number;
  maxAgeSecs?: number;
}

export interface FairFeeCheckResult {
  ok: boolean;
  reason?: string;
  code?: string;
  paidLamports: number;
}

function keyStr(k: { pubkey: { toBase58(): string } | string }): string {
  return typeof k.pubkey === "string" ? k.pubkey : k.pubkey.toBase58();
}

const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/**
 * Sum lamports moved from `creator` to `recipient` by SystemProgram transfer /
 * transferWithSeed instructions in the tx (top-level and inner).
 */
export function sumCreatorFeeTransfers(tx: FairFeeTxView, creator: string, recipient: string): number {
  const ixs: unknown[] = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions),
  ];
  let total = 0;
  for (const raw of ixs) {
    const ix = raw as {
      programId?: { toBase58(): string } | string;
      program?: string;
      parsed?: { type?: string; info?: Record<string, unknown> };
    };
    const pid = typeof ix.programId === "string" ? ix.programId : ix.programId?.toBase58?.();
    if (pid !== SYSTEM_PROGRAM && ix.program !== "system") continue;
    const type = ix.parsed?.type;
    if (type !== "transfer" && type !== "transferWithSeed") continue;
    const info = ix.parsed?.info ?? {};
    if (info.source !== creator || info.destination !== recipient) continue;
    const lamports = Number(info.lamports);
    if (Number.isFinite(lamports) && lamports > 0) total += lamports;
  }
  return total;
}

/** Pure verification of a fee payment transaction. */
export function checkFairFeePayment(input: FairFeeCheckInput): FairFeeCheckResult {
  const recipient = input.recipient ?? FAIR_LAUNCH_FEE_RECIPIENT;
  const tx = input.tx;
  if (!tx || !tx.meta) return { ok: false, reason: "Fee payment transaction not found or not confirmed yet.", code: "fee_not_found", paidLamports: 0 };
  if (tx.meta.err) return { ok: false, reason: "Fee payment transaction failed on-chain.", code: "fee_failed", paidLamports: 0 };

  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  const maxAge = input.maxAgeSecs ?? FAIR_LAUNCH_FEE_MAX_AGE_SECS;
  if (typeof tx.blockTime === "number" && now - tx.blockTime > maxAge) {
    return { ok: false, reason: "Fee payment is too old. Please pay the $1 Fair launch fee again.", code: "fee_expired", paidLamports: 0 };
  }

  const keys = tx.transaction.message.accountKeys;
  const creatorSigned = keys.some((k) => keyStr(k) === input.creator && k.signer);
  if (!creatorSigned) {
    return { ok: false, reason: "Fee payment must be signed by the creator wallet.", code: "fee_wrong_payer", paidLamports: 0 };
  }

  const paid = sumCreatorFeeTransfers(tx, input.creator, recipient);
  if (paid <= 0) {
    return { ok: false, reason: "Fee payment does not transfer SOL from the creator wallet to sol.new.", code: "fee_wrong_recipient", paidLamports: 0 };
  }

  // Cross-check with the recipient's balance delta so a transfer can't be faked by parsing quirks.
  const idx = keys.findIndex((k) => keyStr(k) === recipient);
  const delta = idx >= 0 ? (tx.meta.postBalances[idx] ?? 0) - (tx.meta.preBalances[idx] ?? 0) : 0;
  const effective = Math.min(paid, delta);

  if (effective < input.minLamports) {
    return {
      ok: false,
      reason: `Fee payment too small: received ${Math.max(0, effective)} lamports, need at least ${input.minLamports} lamports ($1).`,
      code: "fee_underpaid",
      paidLamports: Math.max(0, effective),
    };
  }
  return { ok: true, paidLamports: effective };
}

export function isValidSignature(sig: unknown): sig is string {
  if (typeof sig !== "string") return false;
  const s = sig.trim();
  if (s.length < 80 || s.length > 90 || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(s)) return false;
  try {
    return bs58.decode(s).length === 64;
  } catch {
    return false;
  }
}

async function loadTx(connection: Connection, signature: string): Promise<FairFeeTxView | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 1,
    });
    if (tx) return tx as unknown as FairFeeTxView;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

/**
 * Verify the creator's $1 fee payment on-chain and reserve its signature so it
 * can never be reused for another launch. Throws FairFeeError (402) otherwise.
 * Fails closed if the replay store is unavailable.
 */
export async function verifyAndReserveFairFeePayment(opts: {
  connection: Connection;
  signature: unknown;
  creator: string;
  network: "mainnet" | "devnet";
  solUsd: number | null;
}): Promise<{ signature: string; paidLamports: number }> {
  if (opts.signature === undefined || opts.signature === null || opts.signature === "") {
    throw new FairFeeError("Fair launch costs $1. Pay the $1 fee from your wallet to launch.", 402, "fee_required");
  }
  if (!isValidSignature(opts.signature)) {
    throw new FairFeeError("Invalid fee payment signature.", 400, "fee_invalid_signature");
  }
  const signature = opts.signature.trim();

  let tx: FairFeeTxView | null;
  try {
    tx = await loadTx(opts.connection, signature);
  } catch {
    throw new FairFeeError("Could not verify the fee payment on Solana. Try again shortly.", 503, "fee_rpc");
  }

  const minLamports = fairLaunchFeeMinAcceptedLamports(opts.solUsd);
  const check = checkFairFeePayment({ tx, creator: opts.creator, minLamports });
  if (!check.ok) {
    throw new FairFeeError(check.reason ?? "Fee payment could not be verified.", check.code === "fee_not_found" ? 402 : 402, check.code);
  }

  try {
    await ensureTable();
    await db.execute({
      sql: `INSERT INTO fair_launch_fee_payments (signature, creator, network, lamports, status, created_at)
            VALUES (?, ?, ?, ?, 'reserved', ?)`,
      args: [signature, opts.creator, opts.network, check.paidLamports, Math.floor(Date.now() / 1000)],
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/UNIQUE|constraint/i.test(msg)) {
      throw new FairFeeError("This $1 fee payment was already used for a Fair launch.", 402, "fee_replayed");
    }
    throw new FairFeeError("Could not record the fee payment. Try again shortly.", 503, "fee_store");
  }
  return { signature, paidLamports: check.paidLamports };
}

/** Launch failed before anything landed on-chain: free the payment so the creator can retry with it. */
export async function releaseFairFeePayment(signature: string): Promise<void> {
  try {
    await db.execute({
      sql: "DELETE FROM fair_launch_fee_payments WHERE signature = ? AND status = 'reserved'",
      args: [signature],
    });
  } catch {
    /* best effort */
  }
}

/** Launch landed: mark the payment consumed. */
export async function consumeFairFeePayment(signature: string, mint: string): Promise<void> {
  try {
    await db.execute({
      sql: "UPDATE fair_launch_fee_payments SET status = 'used', mint = ? WHERE signature = ?",
      args: [mint, signature],
    });
  } catch {
    /* row stays 'reserved', which still blocks reuse */
  }
}
