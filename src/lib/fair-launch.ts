/**
 * Fair — 69-minute uniform-price fair launch on Solana.
 *
 * Economics (1,000,000,000 total supply, 9 decimals):
 *  - 84% (840,000,000 tokens) → Launch Pool Bucket (bucketIndex 2), pro-rata to depositors
 *  - 15% (150,000,000 tokens) + 95% of raised SOL → Raydium CPMM LP Bucket (bucketIndex 1), LP locked
 *  -  1% ( 10,000,000 tokens) → Unlocked Creator Bucket (bucketIndex 3), recipient = creator wallet
 *  -  5% of raised SOL → Unlocked Fee Bucket (bucketIndex 0), recipient = sol.new dev wallet
 *  - Deposit window: 69 minutes (4,140s), uniform clearing price, optional min/max SOL per wallet
 *
 * Transaction layout (Solana v1 / SIMD-0385, 4,096-byte format):
 *  - Tx 1 (~1,987–2,021 B, atomic): initializeV2 + fee/creator/Raydium/launch-pool buckets
 *                                   + [min/max extensions] + 95/5 & SendStartPrice behaviors + finalizeV2
 *  - Tx 2 (~500 B, best-effort):    claimUnlockedV2 (auto-deliver 1% creator allocation)
 *    (Kept as a separate v1 tx because combining claimUnlockedV2 into Tx 1 exceeds
 *     Solana's 64-entry runtime CPI trace limit: MaxInstructionTraceLengthExceeded.)
 */
import type { Umi, KeypairSigner } from "@metaplex-foundation/umi";
import {
  buildV1Transaction,
  umiInstructionsToV1,
  type BuiltV1Transaction,
  type V1Instruction,
  type V1Signer,
  type V1TransactionConfig,
} from "@/lib/solana-v1-tx";

export const FAIR_TOTAL_SUPPLY_TOKENS = 1_000_000_000;
export const FAIR_DECIMALS = 9;
export const FAIR_DECIMALS_FACTOR = BigInt(1_000_000_000);
export const FAIR_TOTAL_SUPPLY_RAW = BigInt(FAIR_TOTAL_SUPPLY_TOKENS) * FAIR_DECIMALS_FACTOR;

export const FAIR_POOL_PCT = 84;
export const FAIR_LP_PCT = 15;
export const FAIR_CREATOR_PCT = 1;
export const FAIR_POOL_ALLOCATION_RAW = BigInt(840_000_000) * FAIR_DECIMALS_FACTOR;
export const FAIR_LP_ALLOCATION_RAW = BigInt(150_000_000) * FAIR_DECIMALS_FACTOR;
export const FAIR_CREATOR_ALLOCATION_RAW = BigInt(10_000_000) * FAIR_DECIMALS_FACTOR;

export const FAIR_SOL_TO_LP_BPS = 9500; // 95% of raised SOL → Raydium CPMM LP
export const FAIR_SOL_FEE_BPS = 500; // 5% of raised SOL → Fee bucket
export const FAIR_WINDOW_MINUTES = 69;
export const FAIR_WINDOW_SECS = FAIR_WINDOW_MINUTES * 60; // 4,140 seconds
export const FAIR_CLAIM_DELAY_SECS = 60;
export const FAIR_CLAIM_WINDOW_SECS = 30 * 86_400; // 30 days
export const FAIR_CREATOR_CLAIM_WINDOW_SECS = 365 * 86_400; // 365 days

/** Total priority fee per v1 transaction in lamports (NOT microLamports/CU). */
export const FAIR_V1_PRIORITY_FEE_LAMPORTS = BigInt(50_000);
/** Setup + finalize v1 tx resource limits (mainnet sim: ~310–322k CU, ~1.96 MB loaded data). */
export const FAIR_V1_SETUP_CONFIG: V1TransactionConfig = {
  priorityFeeLamports: FAIR_V1_PRIORITY_FEE_LAMPORTS,
  computeUnitLimit: 500_000,
  loadedAccountsDataSizeLimit: 3 * 1024 * 1024, // 3 MiB (96 x 32 KiB pages)
};
/** Best-effort creator 1% claim v1 tx resource limits. */
export const FAIR_V1_CLAIM_CONFIG: V1TransactionConfig = {
  priorityFeeLamports: FAIR_V1_PRIORITY_FEE_LAMPORTS,
  computeUnitLimit: 200_000,
  loadedAccountsDataSizeLimit: 2 * 1024 * 1024, // 2 MiB (64 x 32 KiB pages)
};

export const WSOL_MINT_ADDRESS = "So11111111111111111111111111111111111111112";
export const FAIR_PROGRAM_ID = "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B";
export const FAIR_FEE_TREASURY = "devWkQkd657QJzCw9HFGDEwjvU8ufV96QruYZNYKjDg";

export const FAIR_BUCKET_INDEX = {
  UNLOCKED_FEE: 0,
  RAYDIUM_LP: 1,
  LAUNCH_POOL: 2,
  UNLOCKED_CREATOR: 3,
} as const;

export interface FairLaunchParams {
  name: string;
  symbol: string;
  uri: string;
  /** Creator wallet that receives 1% (10,000,000) of token supply */
  creatorWallet: string;
  /** Optional minimum deposit per wallet in SOL (e.g. 0.05) */
  minDepositSol?: number | null;
  /** Optional maximum deposit per wallet in SOL (e.g. 10) */
  maxDepositSol?: number | null;
  /** Optional fee recipient override (defaults to FAIR_FEE_TREASURY) */
  feeRecipient?: string;
  /** Optional custom mint signer (e.g. vanity mint; defaults to fresh random KeypairSigner) */
  baseMint?: KeypairSigner;
  /** Optional start timestamp in unix seconds (defaults to now) */
  startTimeSecs?: number;
}

export interface BuildFairV1Opts {
  feePayer: string;
  recentBlockhash: string;
  /** Additional signers (e.g. fee payer keypair). baseMint is included automatically for setup tx. */
  signers?: V1Signer[];
  requireAllSignatures?: boolean;
}

export interface FairLaunchBuildResult {
  baseMint: KeypairSigner;
  launchAccount: string;
  unlockedFeeBucket: string;
  unlockedCreatorBucket: string;
  raydiumBucket: string;
  launchPoolBucket: string;
  depositStartTs: number;
  depositEndTs: number;
  claimStartTs: number;
  claimEndTs: number;
  /** All instructions for the single atomic setup + finalizeV2 v1 transaction. */
  setupInstructions: V1Instruction[];
  /** Instructions for the best-effort creator 1% claim v1 transaction. */
  claimCreatorInstructions: V1Instruction[];
  /** Compile & sign the atomic setup + finalizeV2 Solana v1 transaction. */
  buildSetupV1Tx: (opts: BuildFairV1Opts) => BuiltV1Transaction;
  /** Compile & sign the best-effort creator 1% claim Solana v1 transaction. */
  buildClaimCreatorV1Tx: (opts: BuildFairV1Opts) => BuiltV1Transaction;
}

export function timeCondition(unixSecs: bigint) {
  return {
    __kind: "TimeAbsolute" as const,
    padding: Array(47).fill(0) as number[],
    time: unixSecs,
    triggeredTimestamp: null,
  };
}

export async function buildFairLaunchTransactions(
  umi: Umi,
  params: FairLaunchParams,
): Promise<FairLaunchBuildResult> {
  const {
    initializeV2,
    addUnlockedBucketV2Base,
    addRaydiumCpmmBucketV2Base,
    addLaunchPoolBucketV2Base,
    addLaunchPoolBucketV2Extensions,
    setLaunchPoolBucketV2Behaviors,
    finalizeV2,
    claimUnlockedV2,
    findGenesisAccountV2Pda,
    findUnlockedBucketV2Pda,
    findRaydiumCpmmBucketV2Pda,
    findLaunchPoolBucketV2Pda,
  } = await import("@metaplex-foundation/genesis");
  const { generateSigner, publicKey } = await import("@metaplex-foundation/umi");
  const { PublicKey: Web3PublicKey } = await import("@solana/web3.js");
  const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } =
    await import("@solana/spl-token");

  const baseMint = params.baseMint ?? generateSigner(umi);
  const wsol = publicKey(WSOL_MINT_ADDRESS);
  const feeRecipient = publicKey(params.feeRecipient || FAIR_FEE_TREASURY);
  const creatorRecipient = publicKey(params.creatorWallet);

  const [genesisAccount] = findGenesisAccountV2Pda(umi, {
    baseMint: baseMint.publicKey,
    genesisIndex: 0,
  });
  const [unlockedFeeBucket] = findUnlockedBucketV2Pda(umi, {
    genesisAccount,
    bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_FEE,
  });
  const [raydiumBucket] = findRaydiumCpmmBucketV2Pda(umi, {
    genesisAccount,
    bucketIndex: FAIR_BUCKET_INDEX.RAYDIUM_LP,
  });
  const [launchPoolBucket] = findLaunchPoolBucketV2Pda(umi, {
    genesisAccount,
    bucketIndex: FAIR_BUCKET_INDEX.LAUNCH_POOL,
  });
  const [unlockedCreatorBucket] = findUnlockedBucketV2Pda(umi, {
    genesisAccount,
    bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_CREATOR,
  });

  const nowSecs = params.startTimeSecs ?? Math.floor(Date.now() / 1000);
  const depositStartTs = nowSecs;
  const depositEndTs = depositStartTs + FAIR_WINDOW_SECS;
  const claimStartTs = depositEndTs + FAIR_CLAIM_DELAY_SECS;
  const claimEndTs = claimStartTs + FAIR_CLAIM_WINDOW_SECS;
  const creatorClaimEndTs = depositStartTs + FAIR_CREATOR_CLAIM_WINDOW_SECS;

  const wsolWeb3 = new Web3PublicKey(WSOL_MINT_ADDRESS);
  const tokenProgPk = publicKey(TOKEN_PROGRAM_ID.toBase58());
  const ataProgPk = publicKey(ASSOCIATED_TOKEN_PROGRAM_ID.toBase58());

  const feeQuoteAta = getAssociatedTokenAddressSync(
    wsolWeb3,
    new Web3PublicKey(unlockedFeeBucket.toString()),
    true,
  );
  const creatorQuoteAta = getAssociatedTokenAddressSync(
    wsolWeb3,
    new Web3PublicKey(unlockedCreatorBucket.toString()),
    true,
  );

  // Atomic v1 setup builder: initializeV2 + all 4 buckets + optional extensions + behaviors + finalizeV2
  let setupBuilder = initializeV2(umi, {
    baseMint,
    quoteMint: wsol,
    fundingMode: 0,
    totalSupplyBaseToken: FAIR_TOTAL_SUPPLY_RAW,
    name: params.name.trim(),
    symbol: params.symbol.trim().toUpperCase(),
    uri: params.uri,
  })
    .add(
      addUnlockedBucketV2Base(umi, {
        genesisAccount,
        bucket: unlockedFeeBucket,
        baseMint: baseMint.publicKey,
        quoteMint: wsol,
        bucketQuoteTokenAccount: publicKey(feeQuoteAta.toBase58()),
        quoteTokenProgram: tokenProgPk,
        associatedTokenProgram: ataProgPk,
        bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_FEE,
        padding: [0, 0, 0, 0, 0, 0],
        baseTokenAllocation: BigInt(0),
        recipient: feeRecipient,
        claimStartCondition: timeCondition(BigInt(claimStartTs)),
        claimEndCondition: timeCondition(BigInt(claimEndTs)),
      }),
    )
    .add(
      addUnlockedBucketV2Base(umi, {
        genesisAccount,
        bucket: unlockedCreatorBucket,
        baseMint: baseMint.publicKey,
        quoteMint: wsol,
        bucketQuoteTokenAccount: publicKey(creatorQuoteAta.toBase58()),
        quoteTokenProgram: tokenProgPk,
        associatedTokenProgram: ataProgPk,
        bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_CREATOR,
        padding: [0, 0, 0, 0, 0, 0],
        baseTokenAllocation: FAIR_CREATOR_ALLOCATION_RAW,
        recipient: creatorRecipient,
        claimStartCondition: timeCondition(BigInt(depositStartTs)),
        claimEndCondition: timeCondition(BigInt(creatorClaimEndTs)),
      }),
    )
    .add(
      addRaydiumCpmmBucketV2Base(umi, {
        genesisAccount,
        baseMint: baseMint.publicKey,
        bucketIndex: FAIR_BUCKET_INDEX.RAYDIUM_LP,
        padding: [0, 0, 0, 0, 0, 0],
        baseTokenAllocation: FAIR_LP_ALLOCATION_RAW,
        startCondition: timeCondition(BigInt(claimStartTs)),
        deferPoolCreationCost: true,
      }),
    )
    .add(
      addLaunchPoolBucketV2Base(umi, {
        genesisAccount,
        baseMint: baseMint.publicKey,
        bucketIndex: FAIR_BUCKET_INDEX.LAUNCH_POOL,
        padding: [0, 0, 0, 0, 0, 0],
        baseTokenAllocation: FAIR_POOL_ALLOCATION_RAW,
        depositStartCondition: timeCondition(BigInt(depositStartTs)),
        depositEndCondition: timeCondition(BigInt(depositEndTs)),
        claimStartCondition: timeCondition(BigInt(claimStartTs)),
        claimEndCondition: timeCondition(BigInt(claimEndTs)),
      }),
    );

  const extensions: Array<
    | { __kind: "MinimumDepositAmount"; minimumDepositAmount: { amount: bigint } }
    | { __kind: "DepositLimit"; depositLimit: { limit: bigint } }
  > = [];

  if (params.minDepositSol && params.minDepositSol > 0) {
    extensions.push({
      __kind: "MinimumDepositAmount",
      minimumDepositAmount: { amount: BigInt(Math.round(params.minDepositSol * 1e9)) },
    });
  }
  if (params.maxDepositSol && params.maxDepositSol > 0) {
    extensions.push({
      __kind: "DepositLimit",
      depositLimit: { limit: BigInt(Math.round(params.maxDepositSol * 1e9)) },
    });
  }

  if (extensions.length > 0) {
    setupBuilder = setupBuilder.add(
      addLaunchPoolBucketV2Extensions(umi, {
        genesisAccount,
        bucket: launchPoolBucket,
        padding: [0, 0, 0],
        extensions,
      }),
    );
  }

  setupBuilder = setupBuilder
    .add(
      setLaunchPoolBucketV2Behaviors(umi, {
        genesisAccount,
        bucket: launchPoolBucket,
        padding: [0, 0, 0],
        endBehaviors: [
          {
            __kind: "SendQuoteTokenPercentage",
            processed: false,
            percentageBps: FAIR_SOL_TO_LP_BPS,
            padding: [0, 0, 0, 0],
            destinationBucket: raydiumBucket,
          },
          {
            __kind: "SendQuoteTokenPercentage",
            processed: false,
            percentageBps: FAIR_SOL_FEE_BPS,
            padding: [0, 0, 0, 0],
            destinationBucket: unlockedFeeBucket,
          },
          // The Raydium CPMM bucket must receive exactly one SendStartPrice
          // behavior, otherwise finalizeV2 fails with custom error 0x10e.
          {
            __kind: "SendStartPrice",
            processed: false,
            padding: [0, 0, 0, 0, 0, 0],
            destinationBucket: raydiumBucket,
          },
        ],
      }),
    )
    .add(
      // finalizeV2 requires every bucket PDA (bucketCount of them) as read-only
      // remaining accounts, otherwise it fails simulation with
      // MissingFinalizeBucketAccounts (0xb7, "Missing bucket accounts for finalize").
      finalizeV2(umi, {
        genesisAccount,
        baseMint: baseMint.publicKey,
      }).addRemainingAccounts(
        [unlockedFeeBucket, raydiumBucket, launchPoolBucket, unlockedCreatorBucket].map((pubkey) => ({
          pubkey,
          isSigner: false,
          isWritable: false,
        })),
      ),
    );

  // Best-effort auto-delivery: Claim 1% creator allocation (10M tokens) directly to creator wallet
  const claimCreatorBuilder = claimUnlockedV2(umi, {
    genesisAccount,
    bucket: unlockedCreatorBucket,
    baseMint: baseMint.publicKey,
    recipient: creatorRecipient,
  });

  const setupInstructions = umiInstructionsToV1(setupBuilder.getInstructions());
  const claimCreatorInstructions = umiInstructionsToV1(claimCreatorBuilder.getInstructions());
  const baseMintV1Signer: V1Signer = {
    publicKey: baseMint.publicKey.toString(),
    secretKey: baseMint.secretKey,
  };

  return {
    baseMint,
    launchAccount: genesisAccount.toString(),
    unlockedFeeBucket: unlockedFeeBucket.toString(),
    unlockedCreatorBucket: unlockedCreatorBucket.toString(),
    raydiumBucket: raydiumBucket.toString(),
    launchPoolBucket: launchPoolBucket.toString(),
    depositStartTs,
    depositEndTs,
    claimStartTs,
    claimEndTs,
    setupInstructions,
    claimCreatorInstructions,
    buildSetupV1Tx: (opts) =>
      buildV1Transaction({
        feePayer: opts.feePayer,
        recentBlockhash: opts.recentBlockhash,
        instructions: setupInstructions,
        config: FAIR_V1_SETUP_CONFIG,
        signers: [...(opts.signers ?? []), baseMintV1Signer],
        requireAllSignatures: opts.requireAllSignatures ?? true,
      }),
    buildClaimCreatorV1Tx: (opts) =>
      buildV1Transaction({
        feePayer: opts.feePayer,
        recentBlockhash: opts.recentBlockhash,
        instructions: claimCreatorInstructions,
        config: FAIR_V1_CLAIM_CONFIG,
        signers: opts.signers ?? [],
        requireAllSignatures: opts.requireAllSignatures ?? true,
      }),
  };
}
