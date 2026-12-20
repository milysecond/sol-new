/**
 * Fair — 69-minute uniform-price fair launch on Solana.
 *
 * Economics (1,000,000,000 total supply, 9 decimals):
 *  - 50%   (500,000,000 tokens) → Launch Pool Bucket (bucketIndex 2), pro-rata to depositors
 *  - 47.5% (475,000,000 tokens) + 95% of raised SOL → Meteora DAMM v2 LP UnlockedBucketV2 (bucketIndex 1), permanently locked at graduation
 *  -  2.5% ( 25,000,000 tokens) → Unlocked Creator Bucket (bucketIndex 3), recipient = creator wallet
 *  -  5% of raised SOL → Unlocked Fee Bucket (bucketIndex 0), recipient = sol.new dev wallet
 *  - Deposit window: 69 minutes (4,140s), uniform clearing price, optional min/max SOL per wallet
 *
 * Transaction layout (Solana v1 / SIMD-0385, 4,096-byte format):
 *  - Tx 1 (~1,987–2,021 B, atomic): initializeV2 + fee/creator/Meteora-LP/launch-pool buckets
 *                                   + [min/max extensions] + 95/5 behaviors + finalizeV2
 *  - Tx 2 (~500 B, best-effort):    claimUnlockedV2 (auto-deliver 2.5% creator allocation)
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

export const FAIR_POOL_PCT = 50;
export const FAIR_LP_PCT = 47.5;
export const FAIR_CREATOR_PCT = 2.5;
export const FAIR_POOL_ALLOCATION_RAW = BigInt(500_000_000) * FAIR_DECIMALS_FACTOR;
export const FAIR_LP_ALLOCATION_RAW = BigInt(475_000_000) * FAIR_DECIMALS_FACTOR;
export const FAIR_CREATOR_ALLOCATION_RAW = BigInt(25_000_000) * FAIR_DECIMALS_FACTOR;

export const FAIR_SOL_TO_LP_BPS = 9500; // 95% of raised quote → Meteora DAMM v2 LP
export const FAIR_SOL_FEE_BPS = 500; // 5% of raised SOL → Fee bucket

/**
 * Metaplex Genesis SendStartPrice sets the Raydium CPMM start price to the launch-pool
 * clearing price (poolAllocationRaw / raisedQuote). When quoteToLpBps of raised quote is
 * routed to the Raydium bucket, graduateToRaydiumCpmmV2 requires
 *   requiredBase = floor(quoteInSigner * poolAllocationRaw / raisedQuote)
 * which is bounded above by ceil(poolAllocationRaw * quoteToLpBps / 10_000).
 * If lpAllocationRaw < requiredBase, Genesis rejects graduation with InvalidAmount (0x56).
 */
export function isFairAllocationGraduatable(params: {
  poolAllocationRaw: bigint;
  lpAllocationRaw: bigint;
  quoteToLpBps: number;
}): boolean {
  if (params.poolAllocationRaw <= BigInt(0) || params.lpAllocationRaw <= BigInt(0)) return false;
  if (!Number.isInteger(params.quoteToLpBps) || params.quoteToLpBps <= 0 || params.quoteToLpBps > 10_000) {
    return false;
  }
  const requiredLpRaw =
    (params.poolAllocationRaw * BigInt(params.quoteToLpBps) + BigInt(9_999)) / BigInt(10_000);
  return params.lpAllocationRaw >= requiredLpRaw;
}
export const FAIR_WINDOW_MINUTES = 69;
export const FAIR_WINDOW_SECS = FAIR_WINDOW_MINUTES * 60; // 4,140 seconds
/** Deposit window is creator-selectable from 10 to 69 minutes (default 69). */
export const FAIR_DEPOSIT_WINDOW_MIN_MINUTES = 10;
export const FAIR_DEPOSIT_WINDOW_MAX_MINUTES = 69;
export const FAIR_DEPOSIT_WINDOW_DEFAULT_MINUTES = 69;
export const FAIR_CLAIM_DELAY_SECS = 60;
export const FAIR_CLAIM_WINDOW_SECS = 7 * 86_400; // 7 days (default)
/** Claim window is creator-selectable from 1 hour to 7 days (default 7 days). */
export const FAIR_CLAIM_WINDOW_MIN_SECS = 3_600;
export const FAIR_CLAIM_WINDOW_MAX_SECS = 7 * 86_400;
export const FAIR_CLAIM_WINDOW_DEFAULT_SECS = FAIR_CLAIM_WINDOW_SECS;

export type FairWindowParse = { ok: true; secs: number } | { ok: false; error: string };

function finiteNum(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "number" && typeof v !== "string") return NaN;
  const n = typeof v === "number" ? v : Number(v.trim());
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Parse the deposit window from API input. Accepts `depositWindowMins` and/or
 * `depositWindowSecs`; omitted -> default 69 minutes. Must be a whole number of
 * minutes between 10 and 69 (600s..4140s).
 */
export function parseFairDepositWindow(input: {
  depositWindowMins?: unknown;
  depositWindowSecs?: unknown;
}): FairWindowParse {
  const mins = finiteNum(input.depositWindowMins);
  const secs = finiteNum(input.depositWindowSecs);
  const err = `Deposit window must be a whole number of minutes between ${FAIR_DEPOSIT_WINDOW_MIN_MINUTES} and ${FAIR_DEPOSIT_WINDOW_MAX_MINUTES}.`;
  if (Number.isNaN(mins) || Number.isNaN(secs)) return { ok: false, error: err };
  if (mins === null && secs === null) return { ok: true, secs: FAIR_DEPOSIT_WINDOW_DEFAULT_MINUTES * 60 };
  let total: number;
  if (mins !== null) {
    if (!Number.isInteger(mins)) return { ok: false, error: err };
    total = mins * 60;
    if (secs !== null && secs !== total) return { ok: false, error: err };
  } else {
    total = secs as number;
  }
  if (!Number.isInteger(total) || total % 60 !== 0) return { ok: false, error: err };
  if (total < FAIR_DEPOSIT_WINDOW_MIN_MINUTES * 60 || total > FAIR_DEPOSIT_WINDOW_MAX_MINUTES * 60) {
    return { ok: false, error: err };
  }
  return { ok: true, secs: total };
}

/**
 * Parse the claim window from API input. Accepts `claimWindowSecs` and/or
 * `claimWindowHours`; omitted -> default 7 days. Must be between 1 hour (3600s)
 * and 7 days (604800s).
 */
export function parseFairClaimWindow(input: {
  claimWindowSecs?: unknown;
  claimWindowHours?: unknown;
}): FairWindowParse {
  const secs = finiteNum(input.claimWindowSecs);
  const hours = finiteNum(input.claimWindowHours);
  const err = "Claim window must be between 1 hour and 7 days.";
  if (Number.isNaN(secs) || Number.isNaN(hours)) return { ok: false, error: err };
  if (secs === null && hours === null) return { ok: true, secs: FAIR_CLAIM_WINDOW_DEFAULT_SECS };
  let total: number;
  if (secs !== null) {
    total = secs;
    if (hours !== null && Math.round(hours * 3600) !== total) return { ok: false, error: err };
  } else {
    total = Math.round((hours as number) * 3600);
  }
  if (!Number.isInteger(total) || total < FAIR_CLAIM_WINDOW_MIN_SECS || total > FAIR_CLAIM_WINDOW_MAX_SECS) {
    return { ok: false, error: err };
  }
  return { ok: true, secs: total };
}

/** Human label for a claim window in seconds: "1 hour", "12 hours", "3 days", "1 day 6 hours". */
export function formatClaimWindowLabel(secs: number): string {
  const hours = Math.round(secs / 3600);
  if (hours < 24) return hours + (hours === 1 ? " hour" : " hours");
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  const dl = d + (d === 1 ? " day" : " days");
  return h ? dl + " " + h + (h === 1 ? " hour" : " hours") : dl;
}
export const FAIR_CREATOR_CLAIM_WINDOW_SECS = 365 * 86_400; // 365 days
export const FAIR_LP_CLAIM_WINDOW_SECS = 365 * 86_400; // 365 days after claimEndTs

/** Total priority fee per v1 transaction in lamports (NOT microLamports/CU). */
export const FAIR_V1_PRIORITY_FEE_LAMPORTS = BigInt(50_000);
/** Setup + finalize v1 tx resource limits (mainnet sim: ~310–322k CU, ~1.96 MB loaded data). */
export const FAIR_V1_SETUP_CONFIG: V1TransactionConfig = {
  priorityFeeLamports: FAIR_V1_PRIORITY_FEE_LAMPORTS,
  computeUnitLimit: 500_000,
  loadedAccountsDataSizeLimit: 3 * 1024 * 1024, // 3 MiB (96 x 32 KiB pages)
};
/** Best-effort creator 2.5% claim v1 tx resource limits. */
export const FAIR_V1_CLAIM_CONFIG: V1TransactionConfig = {
  priorityFeeLamports: FAIR_V1_PRIORITY_FEE_LAMPORTS,
  computeUnitLimit: 200_000,
  loadedAccountsDataSizeLimit: 2 * 1024 * 1024, // 2 MiB (64 x 32 KiB pages)
};

export const WSOL_MINT_ADDRESS = "So11111111111111111111111111111111111111112";
/** Circle USDC on Solana mainnet (6 decimals). */
export const USDC_MINT_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Circle USDC on Solana devnet (6 decimals). */
export const USDC_MINT_DEVNET = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

/** Quote currency a Fair launch raises in. */
export type FairQuoteSymbol = "SOL" | "USDC";

export interface FairQuoteInfo {
  symbol: FairQuoteSymbol;
  /** Quote token mint (WSOL for SOL). */
  mint: string;
  decimals: number;
  /** True when the quote is (wrapped) SOL, which user deposits must wrap/unwrap. */
  isSol: boolean;
}

export function fairQuoteMintFor(symbol: FairQuoteSymbol, network: "mainnet" | "devnet" = "mainnet"): string {
  if (symbol === "USDC") return network === "devnet" ? USDC_MINT_DEVNET : USDC_MINT_MAINNET;
  return WSOL_MINT_ADDRESS;
}

/**
 * Resolve a user/API supplied quote ("SOL" | "USDC" | a known quote mint pubkey).
 * Empty/undefined defaults to SOL. Returns null for anything unsupported.
 */
export function parseFairQuote(
  input: unknown,
  network: "mainnet" | "devnet" = "mainnet",
): FairQuoteInfo | null {
  const raw = input === null || input === undefined ? "" : String(input).trim();
  const upper = raw.toUpperCase();
  let symbol: FairQuoteSymbol;
  if (!raw || upper === "SOL" || raw === WSOL_MINT_ADDRESS) symbol = "SOL";
  else if (upper === "USDC" || raw === USDC_MINT_MAINNET || raw === USDC_MINT_DEVNET) symbol = "USDC";
  else return null;
  return fairQuoteInfoForMint(fairQuoteMintFor(symbol, network));
}

/** Derive symbol/decimals from an on-chain quote mint. Unknown mints are treated as 9-decimal SOL-like. */
export function fairQuoteInfoForMint(mint: string | null | undefined): FairQuoteInfo {
  if (mint === USDC_MINT_MAINNET || mint === USDC_MINT_DEVNET) {
    return { symbol: "USDC", mint, decimals: 6, isSol: false };
  }
  return { symbol: "SOL", mint: mint || WSOL_MINT_ADDRESS, decimals: 9, isSol: true };
}

/**
 * Convert a UI amount string/number in quote units to raw quote units (exact, no float rounding).
 * Returns null when the input is not a positive decimal with at most `decimals` fractional digits.
 */
export function quoteAmountToRaw(amount: string | number, decimals: number): bigint | null {
  const str = typeof amount === "number" ? (Number.isFinite(amount) ? amount.toString() : "") : amount.trim();
  if (!/^\d*\.?\d*$/.test(str) || !/\d/.test(str)) return null;
  const [whole = "", frac = ""] = str.split(".");
  if (frac.length > decimals) return null;
  const raw = BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
  return raw > BigInt(0) ? raw : null;
}

/** Raw quote units -> UI number. */
export function quoteRawToUi(raw: string | number | bigint | null | undefined, decimals: number): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  return Number(raw) / 10 ** decimals;
}

/** Format a UI quote amount for display: SOL up to 4 dp, USDC 2 dp (more if tiny). */
export function formatQuoteAmount(n: number, symbol: FairQuoteSymbol): string {
  if (!Number.isFinite(n)) return "0";
  if (symbol === "USDC") {
    if (n !== 0 && Math.abs(n) < 0.01) return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}
export const FAIR_PROGRAM_ID = "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B";
export const FAIR_FEE_TREASURY = "devWkQkd657QJzCw9HFGDEwjvU8ufV96QruYZNYKjDg";
/** Settlement wallet that receives the Meteora LP UnlockedBucketV2 and atomically creates + permanently locks the DAMM v2 pool. */
export const FAIR_SETTLEMENT_WALLET = FAIR_FEE_TREASURY;

export const FAIR_BUCKET_INDEX = {
  UNLOCKED_FEE: 0,
  /** Meteora DAMM v2 LP UnlockedBucketV2 (new launches). Distinct PDA from legacy RaydiumCpmmBucketV2 at index 1. */
  METEORA_LP: 1,
  /** Legacy Raydium CPMM LP bucket (older launches, kept for backward compatibility). */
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
  /** Optional Meteora LP settlement wallet override (defaults to feeRecipient / FAIR_SETTLEMENT_WALLET) */
  lpSettlementWallet?: string;
  /** Optional custom mint signer (e.g. vanity mint; defaults to fresh random KeypairSigner) */
  baseMint?: KeypairSigner;
  /** Optional start timestamp in unix seconds (defaults to now) */
  startTimeSecs?: number;
  /**
   * Quote currency: "SOL" (default, WSOL) | "USDC" | a quote mint pubkey.
   * minDepositSol / maxDepositSol are expressed in this quote currency's units.
   */
  quoteMint?: string | null;
  /** Network used to pick the USDC mint (defaults to mainnet). */
  network?: "mainnet" | "devnet";
  /** Deposit window in seconds, 600..4140 (defaults to 69 minutes). */
  depositWindowSecs?: number | null;
  /** Claim window in seconds, 3600..604800 (defaults to 7 days). */
  claimWindowSecs?: number | null;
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
  /** Meteora LP UnlockedBucketV2 PDA (index 1). */
  meteoraLpBucket: string;
  /** Legacy field kept null for new Meteora launches. */
  raydiumBucket: string | null;
  launchPoolBucket: string;
  depositStartTs: number;
  depositEndTs: number;
  claimStartTs: number;
  claimEndTs: number;
  /** Quote token mint the launch raises in (WSOL or USDC). */
  quoteMint: string;
  quoteSymbol: FairQuoteSymbol;
  quoteDecimals: number;
  /** All instructions for the single atomic setup + finalizeV2 v1 transaction. */
  setupInstructions: V1Instruction[];
  /** Instructions for the best-effort creator 1% claim v1 transaction. */
  claimCreatorInstructions: V1Instruction[];
  /** Compile & sign the atomic setup + finalizeV2 Solana v1 transaction. */
  buildSetupV1Tx: (opts: BuildFairV1Opts) => BuiltV1Transaction;
  /** Compile & sign the best-effort creator 1% claim Solana v1 transaction. */
  buildClaimCreatorV1Tx: (opts: BuildFairV1Opts) => BuiltV1Transaction;
}

/** Defence in depth: the builder itself refuses windows outside the allowed range. */
function resolveWindowSecs(
  value: number | null | undefined,
  fallback: number,
  min: number,
  max: number,
  message: string,
): number {
  if (value === null || value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(message);
  return value;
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
    addLaunchPoolBucketV2Base,
    addLaunchPoolBucketV2Extensions,
    setLaunchPoolBucketV2Behaviors,
    finalizeV2,
    claimUnlockedV2,
    findGenesisAccountV2Pda,
    findUnlockedBucketV2Pda,
    findLaunchPoolBucketV2Pda,
  } = await import("@metaplex-foundation/genesis");
  const { generateSigner, publicKey } = await import("@metaplex-foundation/umi");
  const { PublicKey: Web3PublicKey } = await import("@solana/web3.js");
  const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } =
    await import("@solana/spl-token");

  const baseMint = params.baseMint ?? generateSigner(umi);
  const quote = parseFairQuote(params.quoteMint, params.network ?? "mainnet");
  if (!quote) throw new Error("Unsupported quote currency. Choose SOL or USDC.");
  const quoteMintStr = quote.mint;
  const quoteDecimalsFactor = 10 ** quote.decimals;
  // `wsol` kept as the variable name for the quote mint account passed to every Genesis instruction.
  const wsol = publicKey(quoteMintStr);
  const feeRecipient = publicKey(params.feeRecipient || FAIR_FEE_TREASURY);
  const lpSettlementRecipient = publicKey(params.lpSettlementWallet || params.feeRecipient || FAIR_SETTLEMENT_WALLET);
  const creatorRecipient = publicKey(params.creatorWallet);

  const [genesisAccount] = findGenesisAccountV2Pda(umi, {
    baseMint: baseMint.publicKey,
    genesisIndex: 0,
  });
  const [unlockedFeeBucket] = findUnlockedBucketV2Pda(umi, {
    genesisAccount,
    bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_FEE,
  });
  const [meteoraLpBucket] = findUnlockedBucketV2Pda(umi, {
    genesisAccount,
    bucketIndex: FAIR_BUCKET_INDEX.METEORA_LP,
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
  const depositWindowSecs = resolveWindowSecs(
    params.depositWindowSecs,
    FAIR_DEPOSIT_WINDOW_DEFAULT_MINUTES * 60,
    FAIR_DEPOSIT_WINDOW_MIN_MINUTES * 60,
    FAIR_DEPOSIT_WINDOW_MAX_MINUTES * 60,
    "Deposit window must be between 10 and 69 minutes.",
  );
  const claimWindowSecs = resolveWindowSecs(
    params.claimWindowSecs,
    FAIR_CLAIM_WINDOW_DEFAULT_SECS,
    FAIR_CLAIM_WINDOW_MIN_SECS,
    FAIR_CLAIM_WINDOW_MAX_SECS,
    "Claim window must be between 1 hour and 7 days.",
  );
  const depositEndTs = depositStartTs + depositWindowSecs;
  const claimStartTs = depositEndTs + FAIR_CLAIM_DELAY_SECS;
  const claimEndTs = claimStartTs + claimWindowSecs;
  const lpClaimEndTs = claimEndTs + FAIR_LP_CLAIM_WINDOW_SECS;
  const creatorClaimEndTs = depositStartTs + FAIR_CREATOR_CLAIM_WINDOW_SECS;

  const wsolWeb3 = new Web3PublicKey(quoteMintStr);
  const tokenProgPk = publicKey(TOKEN_PROGRAM_ID.toBase58());
  const ataProgPk = publicKey(ASSOCIATED_TOKEN_PROGRAM_ID.toBase58());

  const feeQuoteAta = getAssociatedTokenAddressSync(
    wsolWeb3,
    new Web3PublicKey(unlockedFeeBucket.toString()),
    true,
  );
  const meteoraLpQuoteAta = getAssociatedTokenAddressSync(
    wsolWeb3,
    new Web3PublicKey(meteoraLpBucket.toString()),
    true,
  );
  const creatorQuoteAta = getAssociatedTokenAddressSync(
    wsolWeb3,
    new Web3PublicKey(unlockedCreatorBucket.toString()),
    true,
  );

  if (
    !isFairAllocationGraduatable({
      poolAllocationRaw: FAIR_POOL_ALLOCATION_RAW,
      lpAllocationRaw: FAIR_LP_ALLOCATION_RAW,
      quoteToLpBps: FAIR_SOL_TO_LP_BPS,
    })
  ) {
    throw new Error("Fair launch LP token allocation is insufficient for Raydium graduation at clearing price.");
  }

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
      addUnlockedBucketV2Base(umi, {
        genesisAccount,
        bucket: meteoraLpBucket,
        baseMint: baseMint.publicKey,
        quoteMint: wsol,
        bucketQuoteTokenAccount: publicKey(meteoraLpQuoteAta.toBase58()),
        quoteTokenProgram: tokenProgPk,
        associatedTokenProgram: ataProgPk,
        bucketIndex: FAIR_BUCKET_INDEX.METEORA_LP,
        padding: [0, 0, 0, 0, 0, 0],
        baseTokenAllocation: FAIR_LP_ALLOCATION_RAW,
        recipient: lpSettlementRecipient,
        // Enforce on-chain that LP tokens + raised quote cannot be claimed before the claim window ends.
        claimStartCondition: timeCondition(BigInt(claimEndTs)),
        claimEndCondition: timeCondition(BigInt(lpClaimEndTs)),
      }),
    )
    .add(
      addLaunchPoolBucketV2Base(umi, {
        genesisAccount,
        baseMint: baseMint.publicKey,
        // Defaults to WSOL in the SDK when omitted — must match initializeV2's quote mint.
        quoteMint: wsol,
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
      minimumDepositAmount: { amount: quoteAmountToRaw(params.minDepositSol, quote.decimals) ??
        BigInt(Math.round(params.minDepositSol * quoteDecimalsFactor)) },
    });
  }
  if (params.maxDepositSol && params.maxDepositSol > 0) {
    extensions.push({
      __kind: "DepositLimit",
      depositLimit: { limit: quoteAmountToRaw(params.maxDepositSol, quote.decimals) ??
        BigInt(Math.round(params.maxDepositSol * quoteDecimalsFactor)) },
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
            destinationBucket: meteoraLpBucket,
          },
          {
            __kind: "SendQuoteTokenPercentage",
            processed: false,
            percentageBps: FAIR_SOL_FEE_BPS,
            padding: [0, 0, 0, 0],
            destinationBucket: unlockedFeeBucket,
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
        [unlockedFeeBucket, meteoraLpBucket, launchPoolBucket, unlockedCreatorBucket].map((pubkey) => ({
          pubkey,
          isSigner: false,
          isWritable: false,
        })),
      ),
    );

  // Best-effort auto-delivery: Claim 2.5% creator allocation (25M tokens) directly to creator wallet
  const claimCreatorBuilder = claimUnlockedV2(umi, {
    genesisAccount,
    bucket: unlockedCreatorBucket,
    baseMint: baseMint.publicKey,
    quoteMint: wsol,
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
    meteoraLpBucket: meteoraLpBucket.toString(),
    raydiumBucket: null,
    launchPoolBucket: launchPoolBucket.toString(),
    depositStartTs,
    depositEndTs,
    claimStartTs,
    claimEndTs,
    quoteMint: quoteMintStr,
    quoteSymbol: quote.symbol,
    quoteDecimals: quote.decimals,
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
