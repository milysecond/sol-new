/**
 * User-pays-rent ("self-funded") fallback for Curve and Flat launches.
 *
 * Normally sol.new's dev wallet (devWk…) is fee payer + rent payer. When the dev
 * wallet is at or below its reserve floor (DEV_MIN_LAMPORTS), launches are no
 * longer hard-blocked: the creator's own wallet becomes fee payer and pays the
 * Solana network rent + tx fee (and, for Flat, the $1 fee to devWk) in the same
 * single signature. devWk does not sign and spends 0 lamports.
 *
 * Client-safe: constants + pure helpers only.
 */
/** Same as DEV_MIN_LAMPORTS in dev-wallet.ts (kept local so client bundles stay server-free). */
export const SELF_FUNDED_FLOOR_LAMPORTS = 25_000_000;

/** Curve launch cost to whoever pays rent (~0.0154 SOL simulated). Rounded up for display. */
export const CURVE_SELF_FUNDED_RENT_LAMPORTS = 16_000_000;
/** Flat create cost to whoever pays rent (~0.0133 SOL simulated). Rounded up for display + balance check. */
export const FLAT_SELF_FUNDED_RENT_LAMPORTS = 15_000_000;
/** Extra lamports kept in the creator wallet (tx fee headroom / dust safety). */
export const SELF_FUNDED_FEE_BUFFER_LAMPORTS = 100_000;

export type LaunchFundingMode = "sponsored" | "user";

/** True when sponsored launches must fall back to the creator paying rent. */
export function sponsorBelowFloor(
  devBalanceLamports: number,
  floor: number = SELF_FUNDED_FLOOR_LAMPORTS,
): boolean {
  return !(devBalanceLamports > floor);
}

/** Self-funded when the sponsor is at/below its floor, or the caller explicitly asked. */
export function decideSelfFunded(
  devBalanceLamports: number,
  requested: unknown,
  floor: number = SELF_FUNDED_FLOOR_LAMPORTS,
): boolean {
  return requested === true || sponsorBelowFloor(devBalanceLamports, floor);
}

export function fundingModeFor(selfFunded: boolean): LaunchFundingMode {
  return selfFunded ? "user" : "sponsored";
}

export type Shortfall = {
  requiredLamports: number;
  currentLamports: number;
  shortfallLamports: number;
};

/** Lamports the creator needs for a self-funded Curve launch. */
export function curveSelfFundedRequired(rentLamports: number = CURVE_SELF_FUNDED_RENT_LAMPORTS): number {
  return rentLamports + SELF_FUNDED_FEE_BUFFER_LAMPORTS;
}

/** Lamports the creator needs for a self-funded Flat launch ($1 fee + rent + buffer). */
export function flatSelfFundedRequired(
  feeLamports: number,
  rentLamports: number = FLAT_SELF_FUNDED_RENT_LAMPORTS,
): number {
  return feeLamports + rentLamports + SELF_FUNDED_FEE_BUFFER_LAMPORTS;
}

/** Null when the wallet can pay; otherwise the exact shortfall. */
export function computeShortfall(requiredLamports: number, currentLamports: number): Shortfall | null {
  const current = Math.max(0, Math.floor(currentLamports));
  const required = Math.max(0, Math.ceil(requiredLamports));
  if (current >= required) return null;
  return { requiredLamports: required, currentLamports: current, shortfallLamports: required - current };
}

const sol = (lamports: number) =>
  (Math.max(0, lamports) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 5 });

/** Rounded SOL label, e.g. "~0.016 SOL". */
export function rentSolLabel(lamports: number): string {
  return (
    "~" +
    (lamports / 1e9).toLocaleString("en-US", {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }) +
    " SOL"
  );
}

/** Clear pre-sign banner explaining the temporary user-pays-rent fallback. */
export function selfFundedBannerCopy(
  kind: "curve" | "flat",
  rentLamports?: number,
  reason?: SelfFundedReason | null,
): string {
  const rent = rentSolLabel(
    rentLamports ?? (kind === "curve" ? CURVE_SELF_FUNDED_RENT_LAMPORTS : FLAT_SELF_FUNDED_RENT_LAMPORTS),
  );
  if (reason === "flat") {
    return `Flat launches are self-funded — you pay ${rent} network rent + the $1 launch fee directly.`;
  }
  const why =
    reason === "daily_limit"
      ? `Today's ${FREE_DAILY_LIMIT} free launches are used up`
      : reason === "region"
        ? "Free launches aren't available in your region"
        : "Free launch treasury is temporarily empty";
  if (kind === "curve") {
    return `${why} — you'll pay ${rent} network rent directly to launch now.`;
  }
  return `${why} — you'll pay ${rent} network rent + $1 launch fee directly to launch now.`;
}


// ─── Global daily free-launch quota (UTC day) ────────────────────────────────

/**
 * Global free (sponsored) launches per UTC day for Curve (/curve) only. Flat
 * (/create?type=flat) is never sponsored: the creator always pays rent.
 * Once 24 sponsored launches are used today, further launches fall back to
 * self-funded (creator pays rent) until 00:00 UTC.
 */
export const FREE_DAILY_LIMIT = 24;

export type SelfFundedReason = "low_balance" | "daily_limit" | "region" | "flat";

/** Parse a selfFundedReason value from an API response (null if unknown). */
export function parseSelfFundedReason(v: unknown): SelfFundedReason | null {
  return v === "daily_limit" || v === "low_balance" || v === "region" || v === "flat" ? v : null;
}

/** Unix seconds of 00:00 UTC for the UTC day containing nowMs. */
export function utcDayStartSec(nowMs: number = Date.now()): number {
  const d = new Date(nowMs);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000);
}

/** ISO timestamp of the next 00:00 UTC after nowMs. */
export function nextUtcMidnightIso(nowMs: number = Date.now()): string {
  return new Date((utcDayStartSec(nowMs) + 86_400) * 1000).toISOString();
}

export type FreeDailyQuota = {
  freeDailyLimit: number;
  freeUsedToday: number;
  freeRemainingToday: number;
  freeResetsAt: string;
};

export function freeDailyQuota(usedToday: number, nowMs: number = Date.now(), limit: number = FREE_DAILY_LIMIT): FreeDailyQuota {
  const used = Math.max(0, Math.floor(Number.isFinite(usedToday) ? usedToday : 0));
  return {
    freeDailyLimit: limit,
    freeUsedToday: used,
    freeRemainingToday: Math.max(0, limit - used),
    freeResetsAt: nextUtcMidnightIso(nowMs),
  };
}

/** True when today's sponsored free launches have reached the daily cap. */
export function dailyFreeLimitReached(usedToday: number, limit: number = FREE_DAILY_LIMIT): boolean {
  return usedToday >= limit;
}

/** Countdown label, e.g. "11h 42m", "42m 05s", "9s". */
export function formatResetCountdown(msLeft: number): string {
  const total = Math.max(0, Math.floor(msLeft / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return h + "h " + String(m).padStart(2, "0") + "m";
  if (m > 0) return m + "m " + String(s).padStart(2, "0") + "s";
  return s + "s";
}

/** Counter label, e.g. "17 / 24 free launches left today". */
export function freeCounterLabel(remaining: number, limit: number = FREE_DAILY_LIMIT): string {
  const n = (v: number) => Math.max(0, Math.floor(v)).toLocaleString("en-US");
  return n(remaining) + " / " + n(limit) + " free launches left today";
}

export function insufficientSolMessage(kind: "curve" | "flat", s: Shortfall): string {
  const what = kind === "flat" ? "the $1 Flat fee + network rent" : "network rent";
  return (
    "Not enough SOL to launch. You need " +
    sol(s.requiredLamports) +
    " SOL for " +
    what +
    ", your wallet has " +
    sol(s.currentLamports) +
    " SOL — add " +
    sol(s.shortfallLamports) +
    " SOL to continue."
  );
}

export function insufficientSolPayload(kind: "curve" | "flat", s: Shortfall) {
  return {
    ok: false as const,
    error: insufficientSolMessage(kind, s),
    code: "INSUFFICIENT_SOL" as const,
    requiredLamports: s.requiredLamports,
    currentLamports: s.currentLamports,
    shortfallLamports: s.shortfallLamports,
    selfFunded: true as const,
    fundingMode: "user" as const,
  };
}
