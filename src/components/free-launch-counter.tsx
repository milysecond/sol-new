"use client";

import { useEffect, useState } from "react";
import {
  FREE_DAILY_LIMIT,
  formatResetCountdown,
  freeCounterLabel,
  parseSelfFundedReason,
  type SelfFundedReason,
} from "@/lib/self-funded-launch";

export type FreeLaunchQuotaView = {
  freeDailyLimit: number;
  freeUsedToday: number;
  freeRemainingToday: number;
  freeResetsAt: string;
  selfFundedReason: SelfFundedReason | null;
  known: boolean;
};

/** Pick the daily free-launch counter fields out of a status response (null if absent). */
export function parseFreeLaunchQuota(d: Record<string, unknown> | null | undefined): FreeLaunchQuotaView | null {
  if (!d || typeof d.freeRemainingToday !== "number" || typeof d.freeResetsAt !== "string") return null;
  const limit = typeof d.freeDailyLimit === "number" ? d.freeDailyLimit : FREE_DAILY_LIMIT;
  const reason = parseSelfFundedReason(d.selfFundedReason);
  return {
    freeDailyLimit: limit,
    freeUsedToday: typeof d.freeUsedToday === "number" ? d.freeUsedToday : Math.max(0, limit - d.freeRemainingToday),
    freeRemainingToday: d.freeRemainingToday,
    freeResetsAt: d.freeResetsAt,
    selfFundedReason: reason,
    known: d.freeQuotaKnown !== false,
  };
}

/**
 * Compact live pill: "N / 24 free launches left today" + ticking "Resets in Xh Ym".
 * Amber when none are left or launches are user-pays-rent.
 */
export function FreeLaunchCounter({
  quota,
  selfFunded,
  kind,
  className = "",
}: {
  quota: FreeLaunchQuotaView | null;
  selfFunded: boolean;
  kind: "curve" | "flat";
  className?: string;
}) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  const limit = quota?.freeDailyLimit ?? FREE_DAILY_LIMIT;
  const remaining = quota ? Math.max(0, Math.min(limit, quota.freeRemainingToday)) : null;
  const resetMs = quota ? Date.parse(quota.freeResetsAt) : NaN;
  const countdown = now !== null && Number.isFinite(resetMs) ? formatResetCountdown(resetMs - now) : null;
  const resetExact = Number.isFinite(resetMs)
    ? "Resets at 00:00 UTC (" +
      new Date(resetMs).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", timeZoneName: "short" }) +
      " your time)"
    : "Resets at 00:00 UTC";

  const exhausted = remaining === 0;
  const pct = remaining === null ? 0 : Math.round((remaining / Math.max(1, limit)) * 100);
  const pays = kind === "flat" ? "paying network rent + the $1 launch fee" : "paying ~0.016 SOL network rent";
  const reason = quota?.selfFundedReason ?? null;

  // Single source of truth: when free launches aren't available, this card is the ONLY
  // status shown (no "N / 24 left" count, no full progress bar, no second banner).
  let pausedTitle: string | null = null;
  let pausedDetail: string | null = null;
  if (exhausted || (selfFunded && reason === "daily_limit")) {
    pausedTitle = "No free launches left today";
    pausedDetail = "Today's " + limit + " free launches are used up — you can still launch now by " + pays + ".";
  } else if (selfFunded && reason === "region") {
    pausedTitle = "Free launches unavailable in your region";
    pausedDetail = "Free launches aren't available in your region — you can still launch now by " + pays + ".";
  } else if (selfFunded) {
    pausedTitle = "Free launches paused";
    pausedDetail = "Free launch treasury is temporarily empty — you can still launch now by " + pays + ".";
  }

  if (pausedTitle) {
    return (
      <div
        data-testid={kind + "-free-counter"}
        data-state="paused"
        role="status"
        aria-live="polite"
        title={resetExact}
        className={
          "w-full rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300" +
          (className ? " " + className : "")
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
            <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" />
            <span>{pausedTitle}</span>
          </span>
          <span className="shrink-0 tabular-nums text-amber-700/80 dark:text-amber-300/70" suppressHydrationWarning>
            {countdown ? "Resets in " + countdown : "Resets at 00:00 UTC"}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-snug">{pausedDetail}</p>
      </div>
    );
  }

  return (
    <div
      data-testid={kind + "-free-counter"}
      role="status"
      aria-live="polite"
      title={resetExact}
      className={
        "w-full rounded-2xl border px-3 py-2.5 text-xs " +
        "border-orange-500/25 bg-orange-500/[0.07] text-gray-800 dark:text-white/85" +
        (className ? " " + className : "")
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold tabular-nums">
          <span
            aria-hidden
            className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-500"
          />
          <span className="truncate">
            {remaining === null || !quota?.known ? limit + " free launches per day" : freeCounterLabel(remaining, limit)}
          </span>
        </span>
        <span className="shrink-0 tabular-nums text-gray-600 dark:text-white/60" suppressHydrationWarning>
          {countdown ? "Resets in " + countdown : "Resets at 00:00 UTC"}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10" aria-hidden>
        <div
          className="h-full rounded-full bg-orange-500 transition-[width] duration-500"
          style={{ width: pct + "%" }}
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-gray-500 dark:text-white/50">
        <span className="min-w-0">{limit + " free Curve launches per day."}</span>
        <span className="shrink-0" suppressHydrationWarning>
          {resetExact}
        </span>
      </div>
    </div>
  );
}
