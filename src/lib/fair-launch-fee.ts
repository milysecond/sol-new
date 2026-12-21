/**
 * $1 USD Fair launch fee (server + client safe helpers).
 *
 * Fair launches used to be fully sponsored by sol.new's dev wallet (devWk…jDg),
 * which let bots mint junk tokens for free. Creators now pay $1.00 USD in SOL,
 * converted at the live SOL/USD price, to the Fair fee treasury (devWk…jDg, the
 * same wallet that sponsors the launch rent) BEFORE the server builds or signs
 * anything. Each payment transaction signature can be used for exactly one launch.
 */
import { FAIR_FEE_TREASURY } from "@/lib/fair-launch";

export const FAIR_LAUNCH_FEE_USD = 1;
/** Recipient of the $1 Fair launch fee: the Fair sponsor / fee treasury wallet. */
export const FAIR_LAUNCH_FEE_RECIPIENT = FAIR_FEE_TREASURY;
/** Memo text creators attach to the fee payment (informational). */
export const FAIR_LAUNCH_FEE_MEMO = "sol.new Fair launch fee ($1)";
/**
 * Conservative fallback SOL/USD price if every price source is down. Low on
 * purpose so the SOL amount is never under-charged, and never 0 / free.
 */
export const FAIR_LAUNCH_FEE_FALLBACK_SOL_USD = 20;
/** Minimum lamports ever accepted, regardless of price (safety floor). */
export const FAIR_LAUNCH_FEE_MIN_LAMPORTS = 1_000_000; // 0.001 SOL
/** Price tolerance: accept payments worth >= 95% of $1 at verification time (price drift between quote and payment). */
export const FAIR_LAUNCH_FEE_TOLERANCE = 0.95;
/** A fee payment must be recent (seconds) to be used for a launch. */
export const FAIR_LAUNCH_FEE_MAX_AGE_SECS = 2 * 60 * 60;

const SOL_MINT = "So11111111111111111111111111111111111111112";

/** Convert $1 USD to lamports at solUsd, rounded up. Never returns 0. */
export function fairLaunchFeeLamports(solUsd: number | null | undefined): number {
  const price =
    typeof solUsd === "number" && Number.isFinite(solUsd) && solUsd > 0
      ? solUsd
      : FAIR_LAUNCH_FEE_FALLBACK_SOL_USD;
  const lamports = Math.ceil((FAIR_LAUNCH_FEE_USD / price) * 1e9);
  return Math.max(FAIR_LAUNCH_FEE_MIN_LAMPORTS, lamports);
}

/** Minimum lamports accepted when verifying a payment (tolerance for price drift). */
export function fairLaunchFeeMinAcceptedLamports(solUsd: number | null | undefined): number {
  return Math.max(FAIR_LAUNCH_FEE_MIN_LAMPORTS, Math.floor(fairLaunchFeeLamports(solUsd) * FAIR_LAUNCH_FEE_TOLERANCE));
}

export interface FairFeePrice {
  solUsd: number;
  source: "jupiter" | "fallback";
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Live SOL/USD (Jupiter price/v3, same source as /api/costs) with a safe non-zero fallback. */
export async function fetchFairFeeSolUsd(fetchImpl: FetchLike = fetch): Promise<FairFeePrice> {
  try {
    const res = await fetchImpl(`https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const data = (await res.json()) as Record<string, { usdPrice?: number } | undefined>;
      const p = data?.[SOL_MINT]?.usdPrice;
      if (typeof p === "number" && Number.isFinite(p) && p > 0) return { solUsd: p, source: "jupiter" };
    }
  } catch {
    /* fall through to fallback */
  }
  return { solUsd: FAIR_LAUNCH_FEE_FALLBACK_SOL_USD, source: "fallback" };
}

export function formatFeeSol(lamports: number): string {
  return (lamports / 1e9).toLocaleString("en-US", { maximumFractionDigits: 5 });
}
