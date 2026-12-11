/**
 * Audit P2-H6: "Upgrade & Sweep" — move everything out of a rawid-legacy
 * wallet into a PRF passkey wallet. This is the ONLY flow allowed to unlock a
 * legacy key (getPasskeyKeypair(..., { allowLegacy: true })).
 */
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export const SWEEP_TOKENS_PER_TX = 4;
export const SWEEP_FEE_LAMPORTS = 5_000;

export type SweepTokenAccount = {
  pubkey: string;
  mint: string;
  amount: string;
  decimals: number;
  programId: string;
};

/** Split token accounts into tx-sized batches (pure). */
export function planSweepChunks<T>(items: T[], size = SWEEP_TOKENS_PER_TX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Lamports to send in the final SOL sweep (whole balance minus the fee), 0 if dust. */
export function solSweepLamports(balance: number, fee = SWEEP_FEE_LAMPORTS): number {
  return balance > fee ? balance - fee : 0;
}

export function buildTokenSweepIxs(from: PublicKey, to: PublicKey, accts: SweepTokenAccount[]): TransactionInstruction[] {
  const ixs: TransactionInstruction[] = [];
  for (const a of accts) {
    const program = new PublicKey(a.programId);
    const mint = new PublicKey(a.mint);
    const src = new PublicKey(a.pubkey);
    if (BigInt(a.amount) > BigInt(0)) {
      const dest = getAssociatedTokenAddressSync(mint, to, true, program);
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(from, dest, to, mint, program));
      ixs.push(createTransferCheckedInstruction(src, mint, dest, from, BigInt(a.amount), a.decimals, [], program));
    }
    // Close classic SPL accounts to reclaim rent (Token-2022 may hold withheld fees — leave open).
    if (program.equals(TOKEN_PROGRAM_ID)) ixs.push(createCloseAccountInstruction(src, from, from, [], program));
  }
  return ixs;
}

async function sendIxs(connection: Connection, kp: Keypair, ixs: TransactionInstruction[]): Promise<string> {
  const tx = new Transaction().add(...ixs);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = kp.publicKey;
  tx.sign(kp);
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}

/** Sweep all SPL / Token-2022 balances, then all SOL, from `legacy` to `to`. */
export async function sweepLegacyWallet(opts: {
  legacyKeypair: Keypair;
  to: string;
  rpc: string;
  onProgress?: (msg: string) => void;
}): Promise<string[]> {
  const connection = new Connection(opts.rpc, "confirmed");
  const from = opts.legacyKeypair.publicKey;
  const to = new PublicKey(opts.to);
  if (from.equals(to)) throw new Error("Pick a different (new) wallet to sweep into");
  const sigs: string[] = [];

  const accts: SweepTokenAccount[] = [];
  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const r = await connection.getParsedTokenAccountsByOwner(from, { programId });
    for (const { pubkey, account } of r.value) {
      const info = (account.data as { parsed?: { info?: Record<string, unknown> } }).parsed?.info;
      const ta = info?.tokenAmount as { amount?: string; decimals?: number } | undefined;
      if (!info || !ta) continue;
      accts.push({
        pubkey: pubkey.toBase58(),
        mint: String(info.mint),
        amount: String(ta.amount ?? "0"),
        decimals: Number(ta.decimals ?? 0),
        programId: programId.toBase58(),
      });
    }
  }
  const chunks = planSweepChunks(accts);
  for (let i = 0; i < chunks.length; i++) {
    opts.onProgress?.(`Moving tokens (${i + 1}/${chunks.length})…`);
    const ixs = buildTokenSweepIxs(from, to, chunks[i]!);
    if (ixs.length) sigs.push(await sendIxs(connection, opts.legacyKeypair, ixs));
  }

  opts.onProgress?.("Moving SOL…");
  const bal = await connection.getBalance(from, "confirmed");
  const lamports = solSweepLamports(bal);
  if (lamports > 0) {
    sigs.push(await sendIxs(connection, opts.legacyKeypair, [
      SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports }),
    ]));
  }
  return sigs;
}
