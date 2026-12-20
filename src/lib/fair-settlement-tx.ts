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
