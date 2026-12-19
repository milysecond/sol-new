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
 * Transaction layout (compact Base + Extensions + Behaviors so every tx stays < 1,232 bytes):
 *  - Tx 1 (~771B): initializeV2
 *  - Tx 2 (~1070B): addUnlockedBucketV2Base (idx 0, fee) + addUnlockedBucketV2Base (idx 3, 1% creator)
 *                   + addRaydiumCpmmBucketV2Base (idx 1, 15% LP)
 *  - Tx 3 (~853B): addLaunchPoolBucketV2Base (idx 2, 84% pool) + [addLaunchPoolBucketV2Extensions]
 *                  + setLaunchPoolBucketV2Behaviors (95% Raydium / 5% Fee) + finalizeV2
 */
import type { Umi, KeypairSigner, TransactionBuilder } from "@metaplex-foundation/umi";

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
export const FAIR_SOL_FEE_BPS = 500;    // 5% of raised SOL → Fee bucket
export const FAIR_WINDOW_MINUTES = 69;
export const FAIR_WINDOW_SECS = FAIR_WINDOW_MINUTES * 60; // 4,140 seconds
export const FAIR_CLAIM_DELAY_SECS = 60;
export const FAIR_CLAIM_WINDOW_SECS = 30 * 86_400; // 30 days
export const FAIR_CREATOR_CLAIM_WINDOW_SECS = 365 * 86_400; // 365 days
export const FAIR_PRIORITY_FEE_MICROLAMPORTS = 100_000;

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
  tx1Init: TransactionBuilder;
  tx2Buckets: TransactionBuilder;
  tx3PoolAndFinalize: TransactionBuilder;
  tx4ClaimCreator: TransactionBuilder;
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
  const { ComputeBudgetProgram, PublicKey: Web3PublicKey } = await import("@solana/web3.js");
  const { fromWeb3JsInstruction } = await import("@metaplex-foundation/umi-web3js-adapters");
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

  const priorityFeeIx = {
    instruction: fromWeb3JsInstruction(
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: FAIR_PRIORITY_FEE_MICROLAMPORTS }),
    ),
    signers: [],
    bytesCreatedOnChain: 0,
  };

  // Tx 1: Initialize launch account + SPL mint + Metaplex metadata
  const tx1Init = initializeV2(umi, {
    baseMint,
    quoteMint: wsol,
    fundingMode: 0,
    totalSupplyBaseToken: FAIR_TOTAL_SUPPLY_RAW,
    name: params.name.trim(),
    symbol: params.symbol.trim().toUpperCase(),
    uri: params.uri,
  }).prepend(priorityFeeIx);

  // Tx 2: Fee Bucket (idx 0, 0 tokens, 5% raised SOL) + Creator 1% Bucket (idx 3, 10M tokens) + Raydium LP Bucket (idx 1, 150M tokens)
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

  const ixUnlockedFee = addUnlockedBucketV2Base(umi, {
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
  });

  const ixUnlockedCreator = addUnlockedBucketV2Base(umi, {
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
  });

  const ixRaydium = addRaydiumCpmmBucketV2Base(umi, {
    genesisAccount,
    baseMint: baseMint.publicKey,
    bucketIndex: FAIR_BUCKET_INDEX.RAYDIUM_LP,
    padding: [0, 0, 0, 0, 0, 0],
    baseTokenAllocation: FAIR_LP_ALLOCATION_RAW,
    startCondition: timeCondition(BigInt(claimStartTs)),
    deferPoolCreationCost: true,
  });

  const tx2Buckets = ixUnlockedFee.add(ixUnlockedCreator).add(ixRaydium).prepend(priorityFeeIx);

  // Tx 3: Launch Pool Bucket (idx 2, 840M tokens = 84%) + optional min/max extensions + 95/5 behaviors + finalize
  let tx3PoolAndFinalize = addLaunchPoolBucketV2Base(umi, {
    genesisAccount,
    baseMint: baseMint.publicKey,
    bucketIndex: FAIR_BUCKET_INDEX.LAUNCH_POOL,
    padding: [0, 0, 0, 0, 0, 0],
    baseTokenAllocation: FAIR_POOL_ALLOCATION_RAW,
    depositStartCondition: timeCondition(BigInt(depositStartTs)),
    depositEndCondition: timeCondition(BigInt(depositEndTs)),
    claimStartCondition: timeCondition(BigInt(claimStartTs)),
    claimEndCondition: timeCondition(BigInt(claimEndTs)),
  });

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
    tx3PoolAndFinalize = tx3PoolAndFinalize.add(
      addLaunchPoolBucketV2Extensions(umi, {
        genesisAccount,
        bucket: launchPoolBucket,
        padding: [0, 0, 0],
        extensions,
      }),
    );
  }

  tx3PoolAndFinalize = tx3PoolAndFinalize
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
    )
    .prepend(priorityFeeIx);

  // Tx 4 (optional auto-delivery): Claim 1% creator allocation (10M tokens) directly to creator wallet
  const tx4ClaimCreator = claimUnlockedV2(umi, {
    genesisAccount,
    bucket: unlockedCreatorBucket,
    baseMint: baseMint.publicKey,
    recipient: creatorRecipient,
  }).prepend(priorityFeeIx);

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
    tx1Init,
    tx2Buckets,
    tx3PoolAndFinalize,
    tx4ClaimCreator,
  };
}
