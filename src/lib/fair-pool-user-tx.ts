/**
 * Client-side transaction builders for Fair (Genesis Launch Pool V2) user actions.
 *
 * SOL pools: the Genesis launch pool only accepts *wrapped* SOL (WSOL) as the quote
 * token: `depositLaunchPoolV2` pulls from the depositor's WSOL associated token
 * account and `withdrawLaunchPoolV2` pays WSOL back into it. Sending the bare deposit
 * instruction from a wallet without a WSOL ATA fails simulation with Genesis custom
 * error 169 (0xa9, "The token account is not owned by the expected token program").
 * These builders wrap/unwrap SOL in the same atomic transaction so users only ever
 * deal with native SOL.
 *
 * USDC pools: users deposit straight from (and withdraw straight back into) their
 * USDC ATA. No native SOL is moved, no `syncNative`, and the user's USDC ATA is
 * NEVER closed — we only create it if missing.
 *
 * Every Genesis instruction defaults `quoteMint` to WSOL when omitted, so the pool's
 * quote mint is always passed explicitly.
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
import { WSOL_MINT_ADDRESS } from "@/lib/fair-launch";

export interface FairPoolUserTxInput {
  genesisAccount: PublicKey | string;
  bucket: PublicKey | string;
  baseMint: PublicKey | string;
  /** Pool's quote mint (from the on-chain genesis account). Defaults to WSOL. */
  quoteMint?: PublicKey | string | null;
}

function ensureToolbox(umi: Umi) {
  try {
    umi.programs.getPublicKey("splAssociatedToken");
  } catch {
    umi.use(mplToolbox());
  }
}

/** Resolve the pool quote mint; missing/empty means the legacy WSOL default. */
export function resolvePoolQuoteMint(quoteMint: PublicKey | string | null | undefined): PublicKey {
  const s = quoteMint === null || quoteMint === undefined ? "" : quoteMint.toString().trim();
  return s ? publicKey(s) : publicKey(WSOL_MINT_ADDRESS);
}

/** True when the pool quote is wrapped SOL (needs wrap/unwrap around user actions). */
export function isWsolQuote(quoteMint: PublicKey | string | null | undefined): boolean {
  return resolvePoolQuoteMint(quoteMint).toString() === WRAPPED_SOL_MINT.toString();
}

function userQuoteAta(umi: Umi, mint: PublicKey) {
  const [ata] = findAssociatedTokenPda(umi, {
    mint,
    owner: umi.identity.publicKey,
  });
  return ata;
}

function userWsolAta(umi: Umi) {
  return userQuoteAta(umi, WRAPPED_SOL_MINT);
}

/**
 * Deposit quote tokens into the launch pool.
 * - WSOL pool: wrap `amountLamports` native SOL into the user's WSOL ATA, deposit, close the WSOL ATA.
 * - Other quote (e.g. USDC): ensure the user's quote ATA exists, deposit from it. Amount is in the
 *   quote token's raw units (USDC: 6 decimals).
 */
export function buildFairDepositTx(
  umi: Umi,
  input: FairPoolUserTxInput & { amountLamports: bigint },
): TransactionBuilder {
  ensureToolbox(umi);
  const quoteMint = resolvePoolQuoteMint(input.quoteMint);

  if (!isWsolQuote(quoteMint)) {
    const ata = userQuoteAta(umi, quoteMint);
    return transactionBuilder()
      .add(
        createTokenIfMissing(umi, {
          mint: quoteMint,
          owner: umi.identity.publicKey,
          token: ata,
        }),
      )
      .add(
        depositLaunchPoolV2(umi, {
          genesisAccount: publicKey(input.genesisAccount),
          bucket: publicKey(input.bucket),
          baseMint: publicKey(input.baseMint),
          quoteMint,
          amountQuoteToken: input.amountLamports,
        }),
      );
  }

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

/**
 * Withdraw quote tokens from the pool.
 * - WSOL pool: withdraw into the user's WSOL ATA, then close it so the user receives native SOL.
 * - Other quote (e.g. USDC): withdraw into the user's quote ATA (created if missing); never closed.
 */
export function buildFairWithdrawTx(
  umi: Umi,
  input: FairPoolUserTxInput & { amountLamports: bigint },
): TransactionBuilder {
  ensureToolbox(umi);
  const quoteMint = resolvePoolQuoteMint(input.quoteMint);

  if (!isWsolQuote(quoteMint)) {
    const ata = userQuoteAta(umi, quoteMint);
    return transactionBuilder()
      .add(
        createTokenIfMissing(umi, {
          mint: quoteMint,
          owner: umi.identity.publicKey,
          token: ata,
        }),
      )
      .add(
        withdrawLaunchPoolV2(umi, {
          genesisAccount: publicKey(input.genesisAccount),
          bucket: publicKey(input.bucket),
          baseMint: publicKey(input.baseMint),
          quoteMint,
          amountQuoteToken: input.amountLamports,
        }),
      );
  }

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
      quoteMint: resolvePoolQuoteMint(input.quoteMint),
    }),
  );
}
