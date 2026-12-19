/**
 * Fair — 69-minute uniform-price fair launch on Metaplex Genesis V2.
 *
 * Economics:
 *  - Total supply: 1,000,000,000 tokens (9 decimals)
 *  - 85% (850,000,000 tokens) → Launch Pool Bucket (bucketIndex 2), pro-rata to depositors
 *  - 15% (150,000,000 tokens) + 95% of raised SOL → Raydium CPMM LP Bucket (bucketIndex 1), LP locked
 *  - 5% of raised SOL → Unlocked Fee Bucket (bucketIndex 0), recipient = sol.new treasury
 *  - Deposit window: 69 minutes (4,140s), uniform clearing price, optional min/max SOL per wallet
 *
 * Transaction layout (compact V2 Base + Extensions + Behaviors so every tx stays < 900 bytes):
 *  - Tx 1 (~737B): initializeV2
 *  - Tx 2 (~751B): addUnlockedBucketV2Base (idx 0) + addRaydiumCpmmBucketV2Base (idx 1)
 *  - Tx 3 (~853B): addLaunchPoolBucketV2Base (idx 2) + [addLaunchPoolBucketV2Extensions]
 *                  + setLaunchPoolBucketV2Behaviors (95% Raydium / 5% Fee) + finalizeV2
 */
import type { Keypair } from "@solana/web3.js";
import type { Umi, KeypairSigner, TransactionBuilder } from "@metaplex-foundation/umi";

export const FAIR_TOTAL_SUPPLY_TOKENS = 1_000_000_000;
export const FAIR_DECIMALS = 9;
export const FAIR_DECIMALS_FACTOR = BigInt(1_000_000_000);
export const FAIR_TOTAL_SUPPLY_RAW = BigInt(FAIR_TOTAL_SUPPLY_TOKENS) * FAIR_DECIMALS_FACTOR;

export const FAIR_POOL_PCT = 85;
export const FAIR_LP_PCT = 15;
export const FAIR_POOL_ALLOCATION_RAW = BigInt(850_000_000) * FAIR_DECIMALS_FACTOR;
export const FAIR_LP_ALLOCATION_RAW = BigInt(150_000_000) * FAIR_DECIMALS_FACTOR;

export const FAIR_SOL_TO_LP_BPS = 9500; // 95% of raised SOL → Raydium CPMM LP
export const FAIR_SOL_FEE_BPS = 500;    // 5% of raised SOL → Fee bucket
export const FAIR_WINDOW_MINUTES = 69;
export const FAIR_WINDOW_SECS = FAIR_WINDOW_MINUTES * 60; // 4,140 seconds
export const FAIR_CLAIM_DELAY_SECS = 60;
export const FAIR_CLAIM_WINDOW_SECS = 30 * 86_400; // 30 days
export const FAIR_ESTIMATED_RENT_SOL = 0.025;

export const WSOL_MINT_ADDRESS = "So11111111111111111111111111111111111111112";
export const GENESIS_PROGRAM_ID = "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B";
export const FAIR_FEE_TREASURY = "devWkQkd657QJzCw9HFGDEwjvU8ufV96QruYZNYKjDg";

export const FAIR_BUCKET_INDEX = {
  UNLOCKED_FEE: 0,
  RAYDIUM_LP: 1,
  LAUNCH_POOL: 2,
} as const;

export interface FairLaunchParams {
  name: string;
  symbol: string;
  uri: string;
  /** Optional minimum deposit per wallet in SOL (e.g. 0.05) */
  minDepositSol?: number | null;
  /** Optional maximum deposit per wallet in SOL (e.g. 10) */
  maxDepositSol?: number | null;
  /** Optional fee recipient override (defaults to FAIR_FEE_TREASURY) */
  feeRecipient?: string;
  /** Optional custom mint signer (defaults to fresh random KeypairSigner) */
  baseMint?: KeypairSigner;
  /** Optional start timestamp in unix seconds (defaults to now) */
  startTimeSecs?: number;
}

export interface FairLaunchBuildResult {
  baseMint: KeypairSigner;
  genesisAccount: string;
  unlockedBucket: string;
  raydiumBucket: string;
  launchPoolBucket: string;
  depositStartTs: number;
  depositEndTs: number;
  claimStartTs: number;
  claimEndTs: number;
  tx1Init: TransactionBuilder;
  tx2Buckets: TransactionBuilder;
  tx3PoolAndFinalize: TransactionBuilder;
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
    findGenesisAccountV2Pda,
    findUnlockedBucketV2Pda,
    findRaydiumCpmmBucketV2Pda,
    findLaunchPoolBucketV2Pda,
  } = await import("@metaplex-foundation/genesis");
  const { generateSigner, publicKey } = await import("@metaplex-foundation/umi");

  const baseMint = params.baseMint ?? generateSigner(umi);
  const wsol = publicKey(WSOL_MINT_ADDRESS);
  const feeRecipient = publicKey(params.feeRecipient || FAIR_FEE_TREASURY);

  const [genesisAccount] = findGenesisAccountV2Pda(umi, {
    baseMint: baseMint.publicKey,
    genesisIndex: 0,
  });
  const [unlockedBucket] = findUnlockedBucketV2Pda(umi, {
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

  const nowSecs = params.startTimeSecs ?? Math.floor(Date.now() / 1000);
  const depositStartTs = nowSecs;
  const depositEndTs = depositStartTs + FAIR_WINDOW_SECS;
  const claimStartTs = depositEndTs + FAIR_CLAIM_DELAY_SECS;
  const claimEndTs = claimStartTs + FAIR_CLAIM_WINDOW_SECS;

  // Tx 1: Initialize Genesis V2 + SPL mint + Metaplex metadata
  const tx1Init = initializeV2(umi, {
    baseMint,
    quoteMint: wsol,
    fundingMode: 0,
    totalSupplyBaseToken: FAIR_TOTAL_SUPPLY_RAW,
    name: params.name.trim(),
    symbol: params.symbol.trim().toUpperCase(),
    uri: params.uri,
  });

  // Tx 2: Unlocked Fee Bucket (idx 0, 0 base tokens) + Raydium CPMM LP Bucket (idx 1, 150M tokens = 15%)
  const { PublicKey: Web3PublicKey } = await import("@solana/web3.js");
  const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } =
    await import("@solana/spl-token");
  const unlockedQuoteAta = getAssociatedTokenAddressSync(
    new Web3PublicKey(WSOL_MINT_ADDRESS),
    new Web3PublicKey(unlockedBucket.toString()),
    true,
  );
  const ixUnlocked = addUnlockedBucketV2Base(umi, {
    genesisAccount,
    bucket: unlockedBucket,
    baseMint: baseMint.publicKey,
    quoteMint: wsol,
    bucketQuoteTokenAccount: publicKey(unlockedQuoteAta.toBase58()),
    quoteTokenProgram: publicKey(TOKEN_PROGRAM_ID.toBase58()),
    associatedTokenProgram: publicKey(ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()),
    bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_FEE,
    padding: [0, 0, 0, 0, 0, 0],
    baseTokenAllocation: BigInt(0),
    recipient: feeRecipient,
    claimStartCondition: timeCondition(BigInt(claimStartTs)),
    claimEndCondition: timeCondition(BigInt(claimEndTs)),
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

  const tx2Buckets = ixUnlocked.add(ixRaydium);

  // Tx 3: Launch Pool Bucket (idx 2, 850M tokens = 85%) + optional min/max extensions + 95/5 behaviors + finalize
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
            destinationBucket: unlockedBucket,
          },
        ],
      }),
    )
    .add(
      finalizeV2(umi, {
        genesisAccount,
        baseMint: baseMint.publicKey,
      }),
    );

  return {
    baseMint,
    genesisAccount: genesisAccount.toString(),
    unlockedBucket: unlockedBucket.toString(),
    raydiumBucket: raydiumBucket.toString(),
    launchPoolBucket: launchPoolBucket.toString(),
    depositStartTs,
    depositEndTs,
    claimStartTs,
    claimEndTs,
    tx1Init,
    tx2Buckets,
    tx3PoolAndFinalize,
  };
}

export interface ExecuteFairLaunchResult {
  mint: string;
  genesisAccount: string;
  unlockedBucket: string;
  raydiumBucket: string;
  launchPoolBucket: string;
  signatures: string[];
}

export async function executeFairLaunch(opts: {
  rpc: string;
  walletKind: "passkey" | "external";
  passkeyKeypair?: Keypair;
  externalPublicKey?: string;
  params: FairLaunchParams;
  onStep?: (step: 1 | 2 | 3, label: string) => void;
}): Promise<ExecuteFairLaunchResult> {
  const { createUmiWithKeypair, createUmiWithExternalWallet } = await import("@/lib/umi-passkey");
  const { base58 } = await import("@metaplex-foundation/umi/serializers");

  const umi =
    opts.walletKind === "external"
      ? await createUmiWithExternalWallet(opts.rpc, opts.externalPublicKey!)
      : await createUmiWithKeypair(opts.rpc, opts.passkeyKeypair!);

  const built = await buildFairLaunchTransactions(umi, opts.params);
  const signatures: string[] = [];

  const sendAndConfirmBuilder = async (
    builder: TransactionBuilder,
    extraMintSigner?: KeypairSigner,
  ) => {
    const bh = await umi.rpc.getLatestBlockhash({ commitment: "confirmed" });
    if (opts.walletKind === "external" && extraMintSigner) {
      // External wallets (especially Phantom Lighthouse) must sign FIRST before
      // local keypair signers so any injected guard instructions stay valid.
      const unsigned = builder.setBlockhash(bh).build(umi);
      const walletSigned = await umi.identity.signTransaction(unsigned);
      const fullySigned = await extraMintSigner.signTransaction(walletSigned);
      const sig = await umi.rpc.sendTransaction(fullySigned, { commitment: "confirmed" });
      await umi.rpc.confirmTransaction(sig, {
        commitment: "confirmed",
        strategy: { type: "blockhash", ...bh },
      });
      return base58.deserialize(sig)[0];
    }
    const res = await builder.sendAndConfirm(umi, {
      confirm: { commitment: "confirmed" },
    });
    return base58.deserialize(res.signature)[0];
  };

  opts.onStep?.(1, "Initializing token & metadata (1/3)…");
  signatures.push(await sendAndConfirmBuilder(built.tx1Init, built.baseMint));

  opts.onStep?.(2, "Configuring Raydium LP & 5% fee bucket (2/3)…");
  signatures.push(await sendAndConfirmBuilder(built.tx2Buckets));

  opts.onStep?.(3, "Opening 69-min Fair pool & finalizing (3/3)…");
  signatures.push(await sendAndConfirmBuilder(built.tx3PoolAndFinalize));

  return {
    mint: built.baseMint.publicKey.toString(),
    genesisAccount: built.genesisAccount,
    unlockedBucket: built.unlockedBucket,
    raydiumBucket: built.raydiumBucket,
    launchPoolBucket: built.launchPoolBucket,
    signatures,
  };
}
