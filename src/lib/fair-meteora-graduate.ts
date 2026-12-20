/**
 * Atomic Meteora DAMM v2 (cp-amm) graduation for Fair launches.
 *
 * New Fair launches route 47.5% of base supply (475M tokens) + 95% of raised quote
 * into an UnlockedBucketV2 (bucketIndex 1) whose recipient is sol.new's settlement
 * wallet (devWk…, MINT_DEV_KEYPAIR). Once the claim window ends (claimEndTs):
 *  - Step 1 (if not already run): triggerBehaviorsV2 routes 95% of raised quote to
 *    meteoraLpBucket and 5% to unlockedFeeBucket.
 *  - Step 2 (atomic Solana v1 tx):
 *      1. claimUnlockedV2: transfers 475M base tokens + 95% raised quote from
 *         meteoraLpBucket directly into settlementWallet's base & quote ATAs.
 *      2. CpAmm.createCustomPool (with isLockLiquidity: true): initializes the
 *         Meteora DAMM v2 pool at the exact Fair launch clearing price using 100%
 *         of claimed base + quote tokens and immediately permanently locks the LP
 *         position in the same transaction.
 *      3. (WSOL quote only): closes settlementWallet's WSOL ATA to recover rent.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createCloseAccountInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import BN from "bn.js";
import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  CpAmm,
  MAX_SQRT_PRICE,
  MIN_SQRT_PRICE,
  getBaseFeeParams,
  getDynamicFeeParams,
  getPriceFromSqrtPrice,
  type PoolFeesParams,
} from "@meteora-ag/cp-amm-sdk";
import type { Umi } from "@metaplex-foundation/umi";
import {
  FAIR_V1_PRIORITY_FEE_LAMPORTS,
  WSOL_MINT_ADDRESS,
} from "@/lib/fair-launch";
import {
  buildV1Transaction,
  umiInstructionsToV1,
  type BuiltV1Transaction,
  type V1Instruction,
  type V1TransactionConfig,
} from "@/lib/solana-v1-tx";
import { DEFAULT_FEE_BPS, type FeeTierBps } from "@/lib/pool/damm";

/** Default Meteora DAMM v2 trading fee for Fair launches (1% = 100 bps, matching /pool & /curve). */
export const FAIR_METEORA_FEE_BPS: FeeTierBps = DEFAULT_FEE_BPS;

/** Minimum SOL balance required on the settlement wallet before submitting graduation (~0.02 SOL actual rent + buffer). */
export const METEORA_GRADUATION_MIN_DEV_LAMPORTS = 30_000_000;

/** Solana v1 tx resource config for Step 1 triggerBehaviorsV2. */
export const FAIR_V1_TRIGGER_CONFIG: V1TransactionConfig = {
  priorityFeeLamports: FAIR_V1_PRIORITY_FEE_LAMPORTS,
  computeUnitLimit: 200_000,
  loadedAccountsDataSizeLimit: 2 * 1024 * 1024, // 2 MiB (64 x 32 KiB pages)
};

/** Solana v1 tx resource config for atomic claimUnlockedV2 + createCustomPool + permanentLockPosition. */
export const FAIR_V1_GRADUATE_CONFIG: V1TransactionConfig = {
  priorityFeeLamports: FAIR_V1_PRIORITY_FEE_LAMPORTS,
  computeUnitLimit: 450_000,
  loadedAccountsDataSizeLimit: 4 * 1024 * 1024, // 4 MiB (128 x 32 KiB pages)
};

/** SPL Token SyncNative instruction discriminator (opcode 17). */
const SPL_SYNC_NATIVE_OPCODE = 17;

/**
 * Strip SystemProgram.transfer(payer -> wsolAta) and TokenProgram.SyncNative(wsolAta)
 * instructions emitted by CpAmm.createCustomPool for WSOL pools.
 *
 * In our atomic graduation tx, claimUnlockedV2 ALREADY deposits the exact raised WSOL
 * into settlementWallet's WSOL ATA right before initializeCustomizablePool runs, so
 * wrapping native SOL from settlementWallet would both double-spend and fail.
 */
export function stripWsolWrapInstructions(
  instructions: TransactionInstruction[],
  payer: PublicKey,
  wsolAta: PublicKey,
): TransactionInstruction[] {
  return instructions.filter((ix) => {
    // SystemProgram.transfer(from: payer, to: wsolAta)
    if (
      ix.programId.equals(SystemProgram.programId) &&
      ix.keys.length >= 2 &&
      ix.keys[0].pubkey.equals(payer) &&
      ix.keys[1].pubkey.equals(wsolAta) &&
      ix.data.length >= 4 &&
      ix.data[0] === 2 &&
      ix.data[1] === 0 &&
      ix.data[2] === 0 &&
      ix.data[3] === 0
    ) {
      return false;
    }
    // SPL Token SyncNative(account: wsolAta)
    if (
      ix.programId.equals(TOKEN_PROGRAM_ID) &&
      ix.keys.length === 1 &&
      ix.keys[0].pubkey.equals(wsolAta) &&
      ix.data.length === 1 &&
      ix.data[0] === SPL_SYNC_NATIVE_OPCODE
    ) {
      return false;
    }
    return true;
  });
}

function buildFairMeteoraPoolFees(feeBps: FeeTierBps = FAIR_METEORA_FEE_BPS): PoolFeesParams {
  const baseFee = getBaseFeeParams({
    baseFeeMode: BaseFeeMode.FeeTimeSchedulerLinear,
    feeTimeSchedulerParam: {
      startingFeeBps: feeBps,
      endingFeeBps: feeBps,
      numberOfPeriod: 0,
      totalDuration: 0,
    },
  });
  return {
    baseFee,
    compoundingFeeBps: 0,
    padding: 0,
    dynamicFee: getDynamicFeeParams(feeBps),
  };
}

export interface PrepareMeteoraTriggerV1Args {
  umi: Umi;
  genesisAccount: string;
  launchPoolBucket: string;
  meteoraLpBucket: string;
  feeBucket: string;
  baseMint: string;
  quoteMint: string;
  settlementWallet: Keypair;
  requireAllSignatures?: boolean;
}

/** Prepare Step 1 triggerBehaviorsV2 instructions and return a synchronous v1 tx builder. */
export async function prepareFairMeteoraTriggerV1(
  args: PrepareMeteoraTriggerV1Args,
): Promise<{ instructions: V1Instruction[]; buildTx: (recentBlockhash: string) => BuiltV1Transaction }> {
  const { buildFairSettlementTx } = await import("@/lib/fair-settlement-tx");
  const builder = await buildFairSettlementTx(args.umi, {
    genesisAccount: args.genesisAccount,
    bucket: args.launchPoolBucket,
    baseMint: args.baseMint,
    quoteMint: args.quoteMint,
    lpBucket: args.meteoraLpBucket,
    lpBucketType: "meteora",
    feeBucket: args.feeBucket,
  });
  const instructions = umiInstructionsToV1(builder.getInstructions());
  return {
    instructions,
    buildTx: (recentBlockhash: string) =>
      buildV1Transaction({
        feePayer: args.settlementWallet.publicKey,
        recentBlockhash,
        instructions,
        config: FAIR_V1_TRIGGER_CONFIG,
        signers: [
          {
            publicKey: args.settlementWallet.publicKey,
            secretKey: args.settlementWallet.secretKey,
          },
        ],
        requireAllSignatures: args.requireAllSignatures ?? true,
      }),
  };
}

export interface PrepareMeteoraGraduationV1Args {
  umi: Umi;
  conn: Connection;
  genesisAccount: string;
  meteoraLpBucket: string;
  baseMint: string;
  quoteMint: string;
  baseRaw: bigint;
  quoteRaw: bigint;
  baseDecimals: number;
  quoteDecimals: number;
  settlementWallet: Keypair;
  feeBps?: FeeTierBps;
  positionNftKeypair?: Keypair;
  requireAllSignatures?: boolean;
}

export interface PreparedMeteoraGraduationV1 {
  buildTx: (recentBlockhash: string) => BuiltV1Transaction;
  pool: string;
  position: string;
  positionNft: string;
  initSqrtPrice: string;
  liquidityDelta: string;
  price: number;
  instructions: V1Instruction[];
}

/**
 * Prepare the atomic Solana v1 graduation transaction:
 *   claimUnlockedV2 + CpAmm.createCustomPool (isLockLiquidity: true) [+ close WSOL ATA]
 */
export async function prepareFairMeteoraGraduationV1(
  args: PrepareMeteoraGraduationV1Args,
): Promise<PreparedMeteoraGraduationV1> {
  const { claimUnlockedV2 } = await import("@metaplex-foundation/genesis");
  const { mplToolbox } = await import("@metaplex-foundation/mpl-toolbox");
  args.umi.use(mplToolbox());
  const { createNoopSigner, publicKey } = await import("@metaplex-foundation/umi");

  if (args.baseRaw <= BigInt(0) || args.quoteRaw <= BigInt(0)) {
    throw new Error("Both base and quote LP amounts must be greater than zero to create a Meteora pool.");
  }

  const settlementPk = args.settlementWallet.publicKey;
  const baseMintPk = new PublicKey(args.baseMint);
  const quoteMintPk = new PublicKey(args.quoteMint);
  const isWsolQuote = args.quoteMint === WSOL_MINT_ADDRESS;

  // 1. claimUnlockedV2: transfer 47.5% base tokens + 95% raised quote into settlementWallet ATAs.
  const settlementUmiPk = publicKey(settlementPk.toBase58());
  const claimBuilder = claimUnlockedV2(args.umi, {
    genesisAccount: publicKey(args.genesisAccount),
    bucket: publicKey(args.meteoraLpBucket),
    baseMint: publicKey(args.baseMint),
    quoteMint: publicKey(args.quoteMint),
    recipient: settlementUmiPk,
    payer: createNoopSigner(settlementUmiPk),
  });
  const claimInstructions = umiInstructionsToV1(claimBuilder.getInstructions());

  // 2. Meteora DAMM v2 createCustomPool with exact clearing price and permanent LP lock.
  const tokenAAmount = new BN(args.baseRaw.toString());
  const tokenBAmount = new BN(args.quoteRaw.toString());
  const collectFeeMode = CollectFeeMode.OnlyB;
  const cpAmm = new CpAmm(args.conn);
  const { initSqrtPrice, liquidityDelta } = cpAmm.preparePoolCreationParams({
    tokenAAmount,
    tokenBAmount,
    minSqrtPrice: MIN_SQRT_PRICE,
    maxSqrtPrice: MAX_SQRT_PRICE,
    collectFeeMode,
  });

  const positionNftKeypair = args.positionNftKeypair ?? Keypair.generate();
  const { tx: meteoraTx, pool, position } = await cpAmm.createCustomPool({
    payer: settlementPk,
    creator: settlementPk,
    positionNft: positionNftKeypair.publicKey,
    tokenAMint: baseMintPk,
    tokenBMint: quoteMintPk,
    tokenAAmount,
    tokenBAmount,
    sqrtMinPrice: MIN_SQRT_PRICE,
    sqrtMaxPrice: MAX_SQRT_PRICE,
    initSqrtPrice,
    liquidityDelta,
    poolFees: buildFairMeteoraPoolFees(args.feeBps ?? FAIR_METEORA_FEE_BPS),
    hasAlphaVault: false,
    collectFeeMode,
    activationPoint: null,
    activationType: ActivationType.Timestamp,
    tokenAProgram: TOKEN_PROGRAM_ID,
    tokenBProgram: TOKEN_PROGRAM_ID,
    isLockLiquidity: true,
  });

  const wsolAta = getAssociatedTokenAddressSync(quoteMintPk, settlementPk, false, TOKEN_PROGRAM_ID);
  const meteoraWeb3Ixs = isWsolQuote
    ? stripWsolWrapInstructions(meteoraTx.instructions, settlementPk, wsolAta)
    : meteoraTx.instructions;

  // 3. Reclaim WSOL ATA rent back to settlementWallet if quote is WSOL.
  const cleanupIxs: TransactionInstruction[] = isWsolQuote
    ? [createCloseAccountInstruction(wsolAta, settlementPk, settlementPk, [], TOKEN_PROGRAM_ID)]
    : [];

  const toV1 = (ix: TransactionInstruction): V1Instruction => ({
    programId: ix.programId,
    keys: ix.keys.map((k) => ({
      pubkey: k.pubkey,
      isSigner: k.isSigner,
      isWritable: k.isWritable,
    })),
    data: new Uint8Array(ix.data),
  });

  const instructions: V1Instruction[] = [
    ...claimInstructions,
    ...meteoraWeb3Ixs.map(toV1),
    ...cleanupIxs.map(toV1),
  ];

  return {
    buildTx: (recentBlockhash: string) =>
      buildV1Transaction({
        feePayer: settlementPk,
        recentBlockhash,
        instructions,
        config: FAIR_V1_GRADUATE_CONFIG,
        signers: [
          { publicKey: settlementPk, secretKey: args.settlementWallet.secretKey },
          { publicKey: positionNftKeypair.publicKey, secretKey: positionNftKeypair.secretKey },
        ],
        requireAllSignatures: args.requireAllSignatures ?? true,
      }),
    pool: pool.toBase58(),
    position: position.toBase58(),
    positionNft: positionNftKeypair.publicKey.toBase58(),
    initSqrtPrice: initSqrtPrice.toString(),
    liquidityDelta: liquidityDelta.toString(),
    price: Number(getPriceFromSqrtPrice(initSqrtPrice, args.baseDecimals, args.quoteDecimals).toString()),
    instructions,
  };
}
