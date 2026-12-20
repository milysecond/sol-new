/**
 * Pure eligibility rules for Fair / Genesis launch claim + withdraw buttons.
 * Keep this file dependency-free so it can be unit tested offline (npm run test:fair).
 */

export type FairEligibility = { eligible: boolean; reason: string | null };

export interface FairBuyerClaimInput {
  /** True while pool state for the *current* wallet is still loading. */
  loading: boolean;
  walletConnected: boolean;
  phase: string;
  claimStartTs?: number | null;
  claimEndTs?: number | null;
  /** Total raised in the pool (raw quote units, string). */
  quoteTokenDepositTotal?: string | null;
  depositCount?: number | null;
  /** Connected wallet's on-chain deposit (raw quote units, string) — null/undefined = no deposit record. */
  userDepositRaw?: string | null;
  userClaimed?: boolean | null;
  nowSecs: number;
}

export interface FairCreatorClaimInput {
  loading: boolean;
  wallet: string | null | undefined;
  creatorRecipient?: string | null;
  creatorBucket?: string | null;
  creatorTokenAllocation?: string | null;
  creatorClaimed?: boolean | null;
  creatorClaimStartTs?: number | null;
  creatorClaimEndTs?: number | null;
  nowSecs: number;
}

function rawPositive(v: string | null | undefined): boolean {
  if (v === null || v === undefined || v === "") return false;
  try {
    return BigInt(v) > BigInt(0);
  } catch {
    return false;
  }
}

const no = (reason: string): FairEligibility => ({ eligible: false, reason });
const yes: FairEligibility = { eligible: true, reason: null };

/** Buyer launch-pool claim (claimLaunchPoolV2). */
export function fairBuyerClaimEligibility(i: FairBuyerClaimInput): FairEligibility {
  if (!i.walletConnected) return no("Connect a wallet to claim.");
  if (i.loading) return no("Checking your deposit…");

  const now = i.nowSecs;
  const start = i.claimStartTs ?? 0;
  const end = i.claimEndTs ?? 0;
  if (i.phase === "upcoming" || i.phase === "depositing" || i.phase === "transitioning" || (start > 0 && now < start)) {
    return no("Claim window hasn't opened yet.");
  }
  if (i.phase === "ended" || (end > 0 && now >= end)) return no("Claim window ended.");
  if (i.phase !== "claiming") return no("Claiming isn't available right now.");

  const poolHasDeposits =
    i.quoteTokenDepositTotal !== undefined && i.quoteTokenDepositTotal !== null
      ? rawPositive(i.quoteTokenDepositTotal)
      : (i.depositCount ?? 0) > 0;
  if (!poolHasDeposits) return no("No deposits were made in this launch.");

  if (!rawPositive(i.userDepositRaw)) return no("You didn't deposit in this launch.");
  if (i.userClaimed) return no("Already claimed.");
  return yes;
}

/** Creator 1% unlocked-bucket claim (claimUnlockedV2). */
export function fairCreatorClaimEligibility(i: FairCreatorClaimInput): FairEligibility {
  if (!i.wallet) return no("Connect a wallet to claim.");
  if (i.loading) return no("Checking creator allocation…");
  if (!i.creatorBucket || !i.creatorRecipient || i.wallet !== i.creatorRecipient) {
    return no("Only the launch creator can claim this.");
  }
  if (i.creatorClaimed) return no("Creator allocation already claimed.");
  if (i.creatorTokenAllocation !== undefined && i.creatorTokenAllocation !== null && !rawPositive(i.creatorTokenAllocation)) {
    return no("No creator allocation to claim.");
  }
  const now = i.nowSecs;
  if (i.creatorClaimStartTs && now < i.creatorClaimStartTs) return no("Creator claim hasn't opened yet.");
  if (i.creatorClaimEndTs && now >= i.creatorClaimEndTs) return no("Creator claim window ended.");
  return yes;
}

/** Withdraw is only possible while the deposit window is open and the wallet has an active deposit. */
export function fairWithdrawEligibility(i: {
  loading: boolean;
  walletConnected: boolean;
  phase: string;
  userDepositRaw?: string | null;
}): FairEligibility {
  if (!i.walletConnected) return no("Connect a wallet to withdraw.");
  if (i.loading) return no("Checking your deposit…");
  if (i.phase !== "depositing") return no("Withdrawals are only open during the deposit window.");
  if (!rawPositive(i.userDepositRaw)) return no("You have no deposit to withdraw.");
  return yes;
}
