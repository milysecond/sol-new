import type { Umi, TransactionBuilder } from "@metaplex-foundation/umi";

export type FairGraduationDex = "meteora" | "raydium";

export interface FairSettlementTxInput {
  genesisAccount: string;
  /** Launch pool bucket (primary/inflow bucket). */
  bucket: string;
  baseMint: string;
  quoteMint?: string | null;
  /** LP destination bucket (95% of raised quote). Preferred generic field. */
  lpBucket?: string;
  /** Legacy alias for lpBucket (Raydium CPMM bucket). */
  raydiumBucket?: string;
  /** Whether the LP destination bucket is a Meteora UnlockedBucketV2 or legacy RaydiumCpmmBucketV2. */
  lpBucketType?: FairGraduationDex;
  /** Unlocked fee bucket (receives 5% of raised quote). */
  feeBucket: string;
}

/**
 * Step 1: Trigger settlement (triggerBehaviorsV2). The program requires the end-behavior
 * destination buckets as remaining accounts in (bucket, quote_token_account) pairs, otherwise
 * it fails with "The destination bucket was not found" (0x93).
 *  - Legacy Raydium CPMM bucket: quote tokens live in the ATA of its bucket-signer PDA.
 *  - Meteora LP UnlockedBucketV2 & unlocked fee bucket: quote tokens live in the bucket's own ATA.
 */
export async function buildFairSettlementTx(umi: Umi, input: FairSettlementTxInput): Promise<TransactionBuilder> {
  const { triggerBehaviorsV2, findRaydiumBucketSignerPda } = await import("@metaplex-foundation/genesis");
  const { mplToolbox, findAssociatedTokenPda } = await import("@metaplex-foundation/mpl-toolbox");
  umi.use(mplToolbox());
  const { publicKey } = await import("@metaplex-foundation/umi");
  const { WSOL_MINT_ADDRESS } = await import("@/lib/fair-launch");

  const lpAddr = input.lpBucket ?? input.raydiumBucket;
  if (!lpAddr) throw new Error("LP bucket address is required for settlement.");

  const quoteMint = publicKey(input.quoteMint || WSOL_MINT_ADDRESS);
  const lpBucket = publicKey(lpAddr);
  const feeBucket = publicKey(input.feeBucket);
  const lpBucketType: FairGraduationDex = input.lpBucketType ?? "raydium";

  const lpQuoteOwner =
    lpBucketType === "meteora"
      ? lpBucket
      : findRaydiumBucketSignerPda(umi, { bucket: lpBucket })[0];
  const [lpQuoteAta] = findAssociatedTokenPda(umi, { mint: quoteMint, owner: lpQuoteOwner });
  const [feeQuoteAta] = findAssociatedTokenPda(umi, { mint: quoteMint, owner: feeBucket });

  return triggerBehaviorsV2(umi, {
    quoteMint,
    genesisAccount: publicKey(input.genesisAccount),
    primaryBucket: publicKey(input.bucket),
    baseMint: publicKey(input.baseMint),
  }).addRemainingAccounts(
    [lpBucket, lpQuoteAta, feeBucket, feeQuoteAta].map((pubkey) => ({
      pubkey,
      isSigner: false,
      isWritable: true,
    })),
  );
}

export interface FairGraduationTxInput {
  genesisAccount: string;
  /** Raydium CPMM bucket PDA (legacy pools). */
  raydiumBucket: string;
  baseMint: string;
  quoteMint?: string | null;
  network?: "mainnet" | "devnet";
  /** True when the Raydium bucket was configured with a creatorFee extension. */
  creatorFee?: boolean;
}

/**
 * Legacy Step 2: Graduate a Raydium CPMM bucket to a live Raydium CPMM pool (graduateToRaydiumCpmmV2).
 * Fair launches set deferPoolCreationCost: true, so the caller (umi.payer) pays the ~0.17 SOL
 * Raydium pool creation fee and account rent. Adds a 400k compute-unit limit so Raydium's
 * InitializeWithPermission CPI has plenty of headroom.
 */
export async function buildFairGraduationTx(umi: Umi, input: FairGraduationTxInput): Promise<TransactionBuilder> {
  const { graduateToRaydiumCpmmV2, deriveRaydiumPDAsV2 } = await import("@metaplex-foundation/genesis");
  const { mplToolbox, setComputeUnitLimit } = await import("@metaplex-foundation/mpl-toolbox");
  umi.use(mplToolbox());
  const { publicKey } = await import("@metaplex-foundation/umi");
  const { WSOL_MINT_ADDRESS } = await import("@/lib/fair-launch");

  const baseMint = publicKey(input.baseMint);
  const quoteMint = publicKey(input.quoteMint || WSOL_MINT_ADDRESS);
  const raydiumBucket = publicKey(input.raydiumBucket);
  const pdas = deriveRaydiumPDAsV2(umi, baseMint, raydiumBucket, {
    quoteMint,
    env: input.network === "devnet" ? "devnet" : "mainnet",
    creatorFee: Boolean(input.creatorFee),
  });

  return setComputeUnitLimit(umi, { units: 400_000 }).add(
    graduateToRaydiumCpmmV2(umi, {
      genesisAccount: publicKey(input.genesisAccount),
      bucket: raydiumBucket,
      baseMint,
      quoteMint,
      poolState: pdas.poolState,
      ammConfig: pdas.ammConfig,
      poolAuthority: pdas.poolAuthority,
      lpMint: pdas.lpMint,
      baseVault: pdas.baseVault,
      quoteVault: pdas.quoteVault,
      createPoolFee: pdas.createPoolFee,
      observationState: pdas.observationState,
      raydiumSigner: pdas.raydiumSigner,
      permission: pdas.permission,
      raydiumProgram: pdas.raydiumProgram,
      payer: umi.payer,
    }),
  );
}

export interface FairSettlementGateState {
  phase: string;
  claimEndTs?: number | null;
  settlementTriggered?: boolean | null;
  graduationDex?: FairGraduationDex | null;
  graduated?: boolean | null;
  meteoraGraduated?: boolean | null;
  meteoraGraduationBlockedReason?: string | null;
  raydiumGraduated?: boolean | null;
  raydiumGraduationBlockedReason?: string | null;
}

function isPoolGraduated(state: FairSettlementGateState): boolean {
  return Boolean(state.graduated || state.meteoraGraduated || state.raydiumGraduated);
}

function graduationBlockedReason(state: FairSettlementGateState): string | null {
  return state.graduationDex === "meteora"
    ? (state.meteoraGraduationBlockedReason ?? null)
    : (state.raydiumGraduationBlockedReason ?? null);
}

function dexDisplayName(state: FairSettlementGateState): string {
  return state.graduationDex === "meteora" ? "Meteora" : "Raydium";
}

/**
 * Whether anyone may trigger Step 1 settlement (triggerBehaviorsV2) for a Fair / Genesis launch pool.
 *
 * Settlement is only allowed once the CLAIM window has ended: phase "ended", and (when known)
 * the local clock is at or past claimEndTs. Once all endBehaviors have been processed
 * (settlementTriggered === true) or the pool has graduated, Step 1 is complete and no longer shown.
 */
export function canTriggerFairSettlement(
  state: FairSettlementGateState,
  nowSecs: number = Math.floor(Date.now() / 1000),
): boolean {
  if (isPoolGraduated(state)) return false;
  if (state.settlementTriggered) return false;
  const claimEnd = typeof state.claimEndTs === "number" && Number.isFinite(state.claimEndTs) ? state.claimEndTs : null;
  if (claimEnd !== null && nowSecs < claimEnd) return false;
  if (state.phase === "ended") return true;
  // Stale cached phase: the claim window has finished on the live clock.
  if (state.phase === "claiming" && claimEnd !== null && nowSecs >= claimEnd) return true;
  return false;
}

/** User-facing reason Step 1 settlement is blocked, or null when it is allowed. */
export function fairSettlementBlockReason(
  state: FairSettlementGateState,
  nowSecs: number = Math.floor(Date.now() / 1000),
): string | null {
  if (canTriggerFairSettlement(state, nowSecs)) return null;
  const dex = dexDisplayName(state);
  if (isPoolGraduated(state)) return "This pool has already graduated to " + dex + ".";
  if (state.settlementTriggered) return "Settlement has already been triggered — proceed to " + dex + " LP creation.";
  return "Settlement opens after the claim window ends.";
}

/**
 * Whether graduation (LP pool creation) can run now.
 *  - Legacy Raydium pools: require Step 1 end behaviors processed, not graduated, no blocker.
 *  - Meteora DAMM v2 pools: allowed once the claim window has ended (POST /api/fair/graduate
 *    handles Step 1 triggerBehaviorsV2 automatically if not yet run, then atomically runs
 *    claimUnlockedV2 + createCustomPool + permanentLockPosition).
 */
export function canGraduateFairPool(
  state: FairSettlementGateState,
  nowSecs: number = Math.floor(Date.now() / 1000),
): boolean {
  if (isPoolGraduated(state)) return false;
  if (graduationBlockedReason(state)) return false;
  if (state.graduationDex === "meteora") {
    const claimEnd = typeof state.claimEndTs === "number" && Number.isFinite(state.claimEndTs) ? state.claimEndTs : null;
    if (claimEnd !== null && nowSecs < claimEnd) return false;
    if (state.phase === "ended") return true;
    if (state.phase === "claiming" && claimEnd !== null && nowSecs >= claimEnd) return true;
    return false;
  }
  if (!state.settlementTriggered) return false;
  return true;
}

/** User-facing reason Step 2 graduation is blocked, or null when it is allowed. */
export function fairGraduationBlockReason(
  state: FairSettlementGateState,
  nowSecs: number = Math.floor(Date.now() / 1000),
): string | null {
  if (canGraduateFairPool(state, nowSecs)) return null;
  const dex = dexDisplayName(state);
  if (isPoolGraduated(state)) return "This pool has already graduated to " + dex + ".";
  const blocker = graduationBlockedReason(state);
  if (blocker) return blocker;
  if (state.graduationDex === "meteora") {
    return "Meteora LP creation opens after the claim window ends.";
  }
  return "Trigger settlement first to route funds to the Raydium LP bucket.";
}

export interface RaydiumGraduationCheckInput {
  settlementTriggered: boolean;
  raydiumGraduated: boolean;
  lpBaseAllocationRaw: bigint | string | null | undefined;
  quoteInSignerRaw: bigint | string | null | undefined;
  priceNumeratorRaw: bigint | string | null | undefined;
  priceDenominatorRaw: bigint | string | null | undefined;
  baseDecimals?: number;
}

function toBigIntOrNull(v: bigint | string | null | undefined): bigint | null {
  if (typeof v === "bigint") return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return BigInt(v.trim());
  return null;
}

function formatCompactTokens(raw: bigint, decimals: number): string {
  const tokens = Number(raw) / 10 ** decimals;
  if (!Number.isFinite(tokens)) return raw.toString();
  if (tokens >= 1_000_000_000) {
    const v = tokens / 1_000_000_000;
    return (Number.isInteger(v) ? v.toString() : v.toFixed(2).replace(/\.?0+$/, "")) + "B";
  }
  if (tokens >= 1_000_000) {
    const v = tokens / 1_000_000;
    return (Number.isInteger(v) ? v.toString() : v.toFixed(2).replace(/\.?0+$/, "")) + "M";
  }
  return Math.round(tokens).toLocaleString("en-US");
}

/**
 * Detect on-chain conditions that prevent graduateToRaydiumCpmmV2 from succeeding after Step 1
 * settlement has completed (e.g. legacy 84/15 split pools where SendStartPrice requires 798M base
 * tokens at the clearing price, exceeding the 150M held by the LP bucket → InvalidAmount 0x56).
 */
export function computeRaydiumGraduationBlockedReason(input: RaydiumGraduationCheckInput): string | null {
  if (!input.settlementTriggered || input.raydiumGraduated) return null;

  const lpBase = toBigIntOrNull(input.lpBaseAllocationRaw);
  const quoteInSigner = toBigIntOrNull(input.quoteInSignerRaw);
  const priceNum = toBigIntOrNull(input.priceNumeratorRaw);
  const priceDen = toBigIntOrNull(input.priceDenominatorRaw);
  const decimals = input.baseDecimals ?? 9;

  if (lpBase === null || lpBase <= BigInt(0)) {
    return "Raydium LP bucket holds 0 base tokens, so a Raydium pool cannot be created.";
  }
  if (quoteInSigner === null || quoteInSigner <= BigInt(0)) {
    return "No raised quote funds were routed to the Raydium LP bucket, so a Raydium pool cannot be created.";
  }
  if (priceNum === null || priceNum <= BigInt(0) || priceDen === null || priceDen <= BigInt(0)) {
    return "Start price has not been set on the Raydium LP bucket.";
  }

  const requiredBase = (quoteInSigner * priceNum) / priceDen;
  if (requiredBase <= BigInt(0)) {
    return "Required base token amount rounds to 0, so a Raydium pool cannot be created.";
  }
  if (requiredBase > lpBase) {
    return (
      "This pool's LP bucket holds " +
      formatCompactTokens(lpBase, decimals) +
      " tokens, but graduating at the clearing price requires " +
      formatCompactTokens(requiredBase, decimals) +
      " tokens (legacy split)."
    );
  }
  return null;
}

/**
 * Detect on-chain conditions that prevent Meteora DAMM v2 graduation from succeeding.
 */
export function computeMeteoraGraduationBlockedReason(input: {
  meteoraGraduated: boolean;
  lpBaseAllocationRaw: bigint | string | null | undefined;
  raisedQuoteRaw: bigint | string | null | undefined;
  lpBucketClaimed: boolean;
}): string | null {
  if (input.meteoraGraduated) return null;
  const lpBase = toBigIntOrNull(input.lpBaseAllocationRaw);
  const raised = toBigIntOrNull(input.raisedQuoteRaw);
  if (lpBase === null || lpBase <= BigInt(0)) {
    return "Meteora LP bucket holds 0 base tokens, so a Meteora pool cannot be created.";
  }
  if (raised === null || raised <= BigInt(0)) {
    return "No quote funds were raised during the deposit window, so a Meteora pool cannot be created.";
  }
  if (input.lpBucketClaimed) {
    return "The Meteora LP bucket has already been claimed, but no Meteora DAMM v2 pool was found on-chain.";
  }
  return null;
}
