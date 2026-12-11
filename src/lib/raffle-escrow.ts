/**
 * Raffle prize escrow helpers — deposit to fee-payer wallet, payout to winner.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import {
  connectionForNetwork,
  loadFeePayerKeypair,
  feePayerConfigured,
} from "@/lib/fee-payer";
import { mainnetRpcUrl } from "@/lib/rpc-server";

export { feePayerConfigured };

export function raffleEscrowPubkey(): string {
  return loadFeePayerKeypair().publicKey.toBase58();
}

export async function resolveTokenProgram(
  connection: Connection,
  mint: PublicKey,
): Promise<PublicKey> {
  try {
    await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
    return TOKEN_2022_PROGRAM_ID;
  } catch {
    return TOKEN_PROGRAM_ID;
  }
}

export async function getMintDecimals(
  mintStr: string,
): Promise<{ decimals: number; programId: string }> {
  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  const mint = new PublicKey(mintStr);
  const programId = await resolveTokenProgram(connection, mint);
  const m = await getMint(connection, mint, "confirmed", programId);
  return { decimals: m.decimals, programId: programId.toBase58() };
}

export function uiToRaw(amountUi: string, decimals: number): bigint {
  const s = amountUi.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error("Invalid amount");
  const [whole, frac = ""] = s.split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const raw = BigInt(whole || "0") * BigInt(10 ** decimals) + BigInt(fracPadded || "0");
  if (raw <= BigInt(0)) throw new Error("Amount must be > 0");
  return raw;
}

/** Build deposit ix: creator → escrow ATA (creator pays fees) */
export function buildPrizeDepositInstructions(opts: {
  creator: PublicKey;
  escrow: PublicKey;
  mint: PublicKey;
  amountRaw: bigint;
  decimals: number;
  programId: PublicKey;
}) {
  const fromAta = getAssociatedTokenAddressSync(
    opts.mint,
    opts.creator,
    false,
    opts.programId,
  );
  const toAta = getAssociatedTokenAddressSync(
    opts.mint,
    opts.escrow,
    false,
    opts.programId,
  );
  return [
    createAssociatedTokenAccountIdempotentInstruction(
      opts.creator,
      toAta,
      opts.escrow,
      opts.mint,
      opts.programId,
    ),
    createTransferCheckedInstruction(
      fromAta,
      opts.mint,
      toAta,
      opts.creator,
      opts.amountRaw,
      opts.decimals,
      [],
      opts.programId,
    ),
  ];
}

/**
 * Thrown by payouts. `sent` = the tx may have reached the network (outcome
 * unknown) — callers must NOT retry automatically or reopen the raffle.
 */
export class PayoutError extends Error {
  constructor(message: string, readonly sent: boolean, readonly signature?: string) {
    super(message);
    this.name = "PayoutError";
  }
}

/** Escrow pays winner (escrow is fee payer + signer) */
export async function payoutPrizeFromEscrow(opts: {
  winner: string;
  mint: string;
  amountRaw: bigint;
  decimals: number;
  programId?: string;
}): Promise<{ signature: string }> {
  const payer = loadFeePayerKeypair();
  const connection = connectionForNetwork("mainnet");
  const mint = new PublicKey(opts.mint);
  const winner = new PublicKey(opts.winner);
  const programId = opts.programId
    ? new PublicKey(opts.programId)
    : await resolveTokenProgram(connection, mint);

  const fromAta = getAssociatedTokenAddressSync(
    mint,
    payer.publicKey,
    false,
    programId,
  );
  const toAta = getAssociatedTokenAddressSync(mint, winner, false, programId);

  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(
      payer.publicKey,
      toAta,
      winner,
      mint,
      programId,
    ),
    createTransferCheckedInstruction(
      fromAta,
      mint,
      toAta,
      payer.publicKey,
      opts.amountRaw,
      opts.decimals,
      [],
      programId,
    ),
  );

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer);

  let signature: string;
  try {
    signature = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      maxRetries: 3,
    });
  } catch (e) {
    // Preflight / send rejected — nothing landed.
    throw new PayoutError(e instanceof Error ? e.message : "Payout send failed", false);
  }
  try {
    const conf = await connection.confirmTransaction(
      { signature, blockhash, lastValidBlockHeight },
      "confirmed",
    );
    if (conf.value.err) throw new PayoutError("Payout transaction failed on-chain", false, signature);
  } catch (e) {
    if (e instanceof PayoutError) throw e;
    throw new PayoutError(e instanceof Error ? e.message : "Payout confirm failed", true, signature);
  }
  return { signature };
}

/** Refund prize to creator */
export async function refundPrizeToCreator(opts: {
  creator: string;
  mint: string;
  amountRaw: bigint;
  decimals: number;
  programId?: string;
}): Promise<{ signature: string }> {
  return payoutPrizeFromEscrow({
    winner: opts.creator,
    mint: opts.mint,
    amountRaw: opts.amountRaw,
    decimals: opts.decimals,
    programId: opts.programId,
  });
}

/** Max clock skew allowed between raffle created_at and the deposit blockTime. */
export const DEPOSIT_CLOCK_SKEW_SEC = 60;

type TokenBal = {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount?: { amount?: string };
};

/** Minimal shape of a parsed tx we need (lets tests feed fixtures). */
export type DepositTxLike = {
  blockTime?: number | null;
  meta?: {
    err?: unknown;
    preTokenBalances?: TokenBal[] | null;
    postTokenBalances?: TokenBal[] | null;
  } | null;
  transaction?: {
    message?: {
      accountKeys?: Array<{ pubkey: { toBase58(): string } | string; signer?: boolean }>;
    };
  };
};

function ownerDelta(tx: DepositTxLike, owner: string, mint: string): bigint {
  const sum = (list: TokenBal[] | null | undefined) =>
    (list || [])
      .filter((b) => b.owner === owner && b.mint === mint)
      .reduce((acc, b) => acc + BigInt(b.uiTokenAmount?.amount || "0"), BigInt(0));
  return sum(tx.meta?.postTokenBalances) - sum(tx.meta?.preTokenBalances);
}

function keyStr(k: { toBase58(): string } | string): string {
  return typeof k === "string" ? k : k.toBase58();
}

/** Parse sqlite "YYYY-MM-DD HH:MM:SS" (UTC) or ISO → epoch seconds. */
export function sqliteUtcToSec(s: string | null | undefined): number | null {
  if (!s) return null;
  const iso = /(?:[zZ]|[+-]\d\d:?\d\d)$/.test(s) ? s.replace(" ", "T") : `${s.replace(" ", "T")}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export type DepositCheck = { ok: true } | { ok: false; reason: string };

/**
 * Audit P2-C1: a deposit only counts when ALL hold —
 *  (a) the tx succeeded,
 *  (b) the creator signed it (fee payer or signer) AND the creator's own
 *      token balance for the prize mint dropped by >= prize amount,
 *  (c) the escrow's balance for the prize mint rose by >= prize amount,
 *  (d) blockTime >= raffle created_at - 60s (no replay of older deposits).
 * Signature reuse across raffles is blocked separately (DB unique index).
 */
export function checkDepositTx(
  tx: DepositTxLike | null | undefined,
  opts: { creator: string; escrow: string; mint: string; amountRaw: bigint; createdAt: string | null },
): DepositCheck {
  if (!tx || !tx.meta) return { ok: false, reason: "Transaction not found" };
  if (tx.meta.err) return { ok: false, reason: "Transaction failed" };
  if (opts.amountRaw <= BigInt(0)) return { ok: false, reason: "Bad prize amount" };

  const keys = tx.transaction?.message?.accountKeys || [];
  const creatorSigned = keys.some((k, i) => keyStr(k.pubkey) === opts.creator && (k.signer || i === 0));
  if (!creatorSigned) return { ok: false, reason: "Deposit was not signed by the raffle creator" };

  if (opts.creator === opts.escrow) return { ok: false, reason: "Creator cannot be escrow" };
  if (ownerDelta(tx, opts.creator, opts.mint) > -opts.amountRaw) {
    return { ok: false, reason: "Prize did not come from the creator's wallet" };
  }
  if (ownerDelta(tx, opts.escrow, opts.mint) < opts.amountRaw) {
    return { ok: false, reason: "Escrow did not receive the full prize" };
  }

  const created = sqliteUtcToSec(opts.createdAt);
  if (created == null) return { ok: false, reason: "Raffle has no creation time" };
  if (!tx.blockTime || tx.blockTime < created - DEPOSIT_CLOCK_SKEW_SEC) {
    return { ok: false, reason: "Deposit is older than this raffle" };
  }
  return { ok: true };
}

export async function verifyDepositTx(opts: {
  signature: string;
  mint: string;
  escrow: string;
  creator: string;
  amountRaw: bigint;
  createdAt: string | null;
}): Promise<DepositCheck> {
  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  const tx = await connection.getParsedTransaction(opts.signature, {
    maxSupportedTransactionVersion: 0,
    commitment: "confirmed",
  });
  return checkDepositTx(tx as unknown as DepositTxLike, opts);
}
