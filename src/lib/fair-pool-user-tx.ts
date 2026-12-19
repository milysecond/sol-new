/**
 * Client-side transaction builders for Fair (Genesis Launch Pool V2) user actions.
 *
 * The Genesis launch pool only accepts *wrapped* SOL (WSOL) as the quote token:
 * `depositLaunchPoolV2` pulls from the depositor's WSOL associated token account and
 * `withdrawLaunchPoolV2` pays WSOL back into it. Sending the bare deposit instruction
 * from a wallet without a WSOL ATA fails simulation with Genesis custom error 169
 * (0xa9, "The token account is not owned by the expected token program").
 *
 * These builders wrap/unwrap SOL in the same atomic transaction so users only ever
 * deal with native SOL.
 */
import {
  publicKey,
  transactionBuilder,
  type PublicKey,
  type TransactionBuilder,
  type Umi,
} from "@metaplex-foundation/umi";
import {
  closeToken,
  createTokenIfMissing,
  findAssociatedTokenPda,
  mplToolbox,
  syncNative,
  transferSol,
} from "@metaplex-foundation/mpl-toolbox";
import {
  claimLaunchPoolV2,
  depositLaunchPoolV2,
  withdrawLaunchPoolV2,
  WRAPPED_SOL_MINT,
} from "@metaplex-foundation/genesis";

export interface FairPoolUserTxInput {
  genesisAccount: PublicKey | string;
  bucket: PublicKey | string;
  baseMint: PublicKey | string;
}

function ensureToolbox(umi: Umi) {
  try {
    umi.programs.getPublicKey("splAssociatedToken");
  } catch {
    umi.use(mplToolbox());
  }
}

function userWsolAta(umi: Umi) {
  const [ata] = findAssociatedTokenPda(umi, {
    mint: WRAPPED_SOL_MINT,
    owner: umi.identity.publicKey,
  });
  return ata;
}

/** Wrap `amountLamports` of native SOL into the user's WSOL ATA, deposit it, then close the WSOL ATA. */
export function buildFairDepositTx(
  umi: Umi,
  input: FairPoolUserTxInput & { amountLamports: bigint },
): TransactionBuilder {
  ensureToolbox(umi);
  const ata = userWsolAta(umi);
  return transactionBuilder()
    .add(
      createTokenIfMissing(umi, {
        mint: WRAPPED_SOL_MINT,
        owner: umi.identity.publicKey,
        token: ata,
      }),
    )
    .add(
      transferSol(umi, {
        source: umi.identity,
        destination: publicKey(ata),
        amount: { basisPoints: input.amountLamports, identifier: "SOL", decimals: 9 },
      }),
    )
    .add(syncNative(umi, { account: ata }))
    .add(
      depositLaunchPoolV2(umi, {
        genesisAccount: publicKey(input.genesisAccount),
        bucket: publicKey(input.bucket),
        baseMint: publicKey(input.baseMint),
        amountQuoteToken: input.amountLamports,
      }),
    )
    // Unwrap: returns the WSOL ATA rent (+ any leftover WSOL) to the user as native SOL.
    .add(closeToken(umi, { account: ata, destination: umi.identity.publicKey, owner: umi.identity }));
}

/** Withdraw WSOL from the pool into the user's WSOL ATA, then close it so the user receives native SOL. */
export function buildFairWithdrawTx(
  umi: Umi,
  input: FairPoolUserTxInput & { amountLamports: bigint },
): TransactionBuilder {
  ensureToolbox(umi);
  const ata = userWsolAta(umi);
  return transactionBuilder()
    .add(
      withdrawLaunchPoolV2(umi, {
        genesisAccount: publicKey(input.genesisAccount),
        bucket: publicKey(input.bucket),
        baseMint: publicKey(input.baseMint),
        amountQuoteToken: input.amountLamports,
      }),
    )
    .add(closeToken(umi, { account: ata, destination: umi.identity.publicKey, owner: umi.identity }));
}

/** Claim the depositor's token allocation (delivered to the recipient's base-token ATA, created by the program if missing). */
export function buildFairClaimTx(umi: Umi, input: FairPoolUserTxInput): TransactionBuilder {
  ensureToolbox(umi);
  return transactionBuilder().add(
    claimLaunchPoolV2(umi, {
      genesisAccount: publicKey(input.genesisAccount),
      bucket: publicKey(input.bucket),
      baseMint: publicKey(input.baseMint),
    }),
  );
}
