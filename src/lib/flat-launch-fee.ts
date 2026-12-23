/**
 * $1 USD Flat launch fee (server + client safe helpers).
 *
 * Flat launches (/create?type=flat) cost $1.00 USD in SOL, converted at the
 * live SOL/USD price with exactly the same quoting, floor and fallback as the
 * $1 Fair launch fee, paid to the same sol.new launch-fee treasury.
 *
 * The fee is charged ATOMICALLY: a single SystemProgram transfer from the
 * creator's wallet to the treasury is added to the sponsored Flat launch
 * transaction itself, so the creator only pays $1 if the token is created.
 */
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  FAIR_LAUNCH_FEE_MIN_LAMPORTS,
  FAIR_LAUNCH_FEE_RECIPIENT,
  FAIR_LAUNCH_FEE_USD,
  fairLaunchFeeLamports,
  formatFeeSol,
} from "@/lib/fair-launch-fee";

export const FLAT_LAUNCH_FEE_USD = FAIR_LAUNCH_FEE_USD;
/** Same treasury as the $1 Fair launch fee. */
export const FLAT_LAUNCH_FEE_RECIPIENT = FAIR_LAUNCH_FEE_RECIPIENT;
export const FLAT_LAUNCH_FEE_MIN_LAMPORTS = FAIR_LAUNCH_FEE_MIN_LAMPORTS;
/**
 * Client-side hard ceiling on the fee transfer (0.5 SOL ≈ $1 at $2/SOL). Stops a
 * tampered server from charging far more than $1 even if SOL crashes.
 */
export const FLAT_LAUNCH_FEE_MAX_LAMPORTS = 500_000_000;
/** Extra lamports the creator needs beyond the fee (rent-exempt dust / safety). */
export const FLAT_LAUNCH_FEE_BUFFER_LAMPORTS = 1_000_000;

export const flatLaunchFeeLamports = fairLaunchFeeLamports;
export { formatFeeSol };

/** The atomic $1 fee transfer: creator (owner) -> sol.new launch-fee treasury. */
export function buildFlatLaunchFeeInstruction(owner: PublicKey, lamports: number): TransactionInstruction {
  if (!Number.isSafeInteger(lamports) || lamports < FLAT_LAUNCH_FEE_MIN_LAMPORTS) {
    throw new Error("Invalid Flat launch fee amount");
  }
  return SystemProgram.transfer({
    fromPubkey: owner,
    toPubkey: new PublicKey(FLAT_LAUNCH_FEE_RECIPIENT),
    lamports,
  });
}

/** Lamports the creator must hold to pay the fee (fee + buffer). */
export function flatLaunchFeeRequiredBalance(feeLamports: number): number {
  return feeLamports + FLAT_LAUNCH_FEE_BUFFER_LAMPORTS;
}

/** Clear insufficient-balance message (lamports formatted with thousands commas via formatFeeSol). */
export function flatLaunchFeeInsufficientMessage(feeLamports: number, balanceLamports: number): string {
  return (
    "Not enough SOL for the $1 Flat launch fee. You need about " +
    formatFeeSol(flatLaunchFeeRequiredBalance(feeLamports)) +
    " SOL, and your wallet has " +
    formatFeeSol(Math.max(0, balanceLamports)) +
    " SOL."
  );
}
