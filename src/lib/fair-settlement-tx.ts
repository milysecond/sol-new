import type { Umi, TransactionBuilder } from "@metaplex-foundation/umi";

export interface FairSettlementTxInput {
  genesisAccount: string;
  /** Launch pool bucket (primary/inflow bucket). */
  bucket: string;
  baseMint: string;
  quoteMint?: string | null;
  /** Raydium CPMM bucket (receives 95% of raised quote). */
  raydiumBucket: string;
  /** Unlocked fee bucket (receives 5% of raised quote). */
  feeBucket: string;
}

/**
 * Trigger settlement (triggerBehaviorsV2). The program requires the end-behavior destination
 * buckets as remaining accounts in (bucket, quote_token_account) pairs, otherwise it fails with
 * "The destination bucket was not found" (0x93). Raydium bucket quote tokens live in the ATA of
 * its bucket-signer PDA; the unlocked fee bucket's quote tokens live in the bucket's own ATA.
 */
export async function buildFairSettlementTx(umi: Umi, input: FairSettlementTxInput): Promise<TransactionBuilder> {
  const { triggerBehaviorsV2, findRaydiumBucketSignerPda } = await import("@metaplex-foundation/genesis");
  const { findAssociatedTokenPda } = await import("@metaplex-foundation/mpl-toolbox");
  const { publicKey } = await import("@metaplex-foundation/umi");
  const { WSOL_MINT_ADDRESS } = await import("@/lib/fair-launch");

  const quoteMint = publicKey(input.quoteMint || WSOL_MINT_ADDRESS);
  const raydiumBucket = publicKey(input.raydiumBucket);
  const feeBucket = publicKey(input.feeBucket);
  const [raydiumSigner] = findRaydiumBucketSignerPda(umi, { bucket: raydiumBucket });
  const [raydiumQuoteAta] = findAssociatedTokenPda(umi, { mint: quoteMint, owner: raydiumSigner });
  const [feeQuoteAta] = findAssociatedTokenPda(umi, { mint: quoteMint, owner: feeBucket });

  return triggerBehaviorsV2(umi, {
    quoteMint,
    genesisAccount: publicKey(input.genesisAccount),
    primaryBucket: publicKey(input.bucket),
    baseMint: publicKey(input.baseMint),
  }).addRemainingAccounts(
    [raydiumBucket, raydiumQuoteAta, feeBucket, feeQuoteAta].map((pubkey) => ({
      pubkey,
      isSigner: false,
      isWritable: true,
    })),
  );
}

export interface FairSettlementGateState {
  phase: string;
  claimEndTs?: number | null;
  raydiumGraduated?: boolean | null;
}

/**
 * Whether anyone may trigger settlement (triggerBehaviorsV2) for a Fair / Genesis launch pool.
 *
 * Settlement is only allowed once the CLAIM window has ended: phase "ended", and (when known)
 * the local clock is at or past claimEndTs. The cached phase can lag the live clock by up to one
 * 15s poll, so a stale "claiming" phase is treated as ended once nowSecs >= claimEndTs, and a
 * stale "ended" phase is rejected while nowSecs < claimEndTs. Already-graduated pools are never
 * triggerable. Settlement account availability is checked separately by the caller so the card
 * still renders when the pool is otherwise ready.
 */
export function canTriggerFairSettlement(
  state: FairSettlementGateState,
  nowSecs: number = Math.floor(Date.now() / 1000),
): boolean {
  if (state.raydiumGraduated) return false;
  const claimEnd = typeof state.claimEndTs === "number" && Number.isFinite(state.claimEndTs) ? state.claimEndTs : null;
  if (claimEnd !== null && nowSecs < claimEnd) return false;
  if (state.phase === "ended") return true;
  // Stale cached phase: the claim window has finished on the live clock.
  if (state.phase === "claiming" && claimEnd !== null && nowSecs >= claimEnd) return true;
  return false;
}

/** User-facing reason settlement is blocked, or null when it is allowed. */
export function fairSettlementBlockReason(
  state: FairSettlementGateState,
  nowSecs: number = Math.floor(Date.now() / 1000),
): string | null {
  if (canTriggerFairSettlement(state, nowSecs)) return null;
  if (state.raydiumGraduated) return "This pool has already been settled.";
  return "Settlement opens after the claim window ends.";
}
