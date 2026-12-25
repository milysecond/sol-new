"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ChevronDown, Scale, Sparkles, TrendingUp } from "lucide-react";
import { CURVE_GRADUATION_SOL } from "@/lib/curve-launch";
import { createLaunchHref, type CreateLaunchChoice } from "@/lib/create-launch-choice";

/**
 * Curve-first launch picker shown at the top of /create, /curve and /fair.
 * Curve is the hero: free launch, tradable instantly, graduates at 42.069 SOL.
 * Flat and Fair are tucked under a compact "More launch types" disclosure so
 * first-time creators land on Curve, while power users can switch in one tap.
 * The disclosure opens automatically when Flat or Fair is the active flow.
 */
// ?from=meme never changes while this component stays mounted (switching launch type remounts it).
const subscribeNoop = () => () => {};
const readFromMeme = () => new URLSearchParams(window.location.search).get("from") === "meme";

export function LaunchTypeChoice({
  active,
  curveFreeActive = true,
}: {
  active: CreateLaunchChoice;
  /** False when Curve launches are currently self-funded (paused treasury, quota used, region). */
  curveFreeActive?: boolean;
}) {
  // Keep ?from=meme when switching Curve / Flat / Fair so the meme handoff survives.
  const fromMeme = useSyncExternalStore(subscribeNoop, readFromMeme, () => false);
  const hrefFor = (choice: CreateLaunchChoice) => {
    const base = createLaunchHref(choice);
    if (!fromMeme) return base;
    return base + (base.includes("?") ? "&" : "?") + "from=meme";
  };
  const secondaryActive = active !== "curve";
  const pill =
    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition min-h-[32px]";
  const pillIdle =
    "border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60 hover:border-orange-400/50 hover:text-gray-900 dark:hover:text-white";
  const pillOn = "border-orange-400 bg-orange-500/10 text-gray-900 dark:text-white ring-1 ring-orange-400/40";

  return (
    <div className="space-y-2" data-testid="launch-type">
      <Link
        href={hrefFor("curve")}
        aria-current={active === "curve" ? "page" : undefined}
        data-testid="launch-type-curve"
        data-active={active === "curve" ? "true" : "false"}
        className={
          "flex items-start gap-3 rounded-2xl border p-3 transition " +
          (active === "curve"
            ? "border-orange-400 bg-orange-500/10 ring-1 ring-orange-400/40"
            : "border-black/10 dark:border-white/10 hover:border-orange-400/50")
        }
      >
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-white">
          <TrendingUp size={18} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-sm font-bold text-gray-900 dark:text-white">Curve launch</span>
            <span className="rounded-full bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-orange-600 dark:text-orange-400">
              Recommended
            </span>
          </span>
          <span className="mt-0.5 block text-[11px] leading-snug text-gray-500 dark:text-white/50">
            {curveFreeActive ? "Free launch" : "~0.016 SOL rent"} · tradable instantly on Jupiter, Photon, Axiom &amp; GMGN · graduates at{" "}
            {CURVE_GRADUATION_SOL} SOL to Meteora
          </span>
        </span>
      </Link>

      <details className="group" open={secondaryActive} data-testid="launch-type-more">
        <summary
          className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-full px-1 py-0.5 text-[11px] font-medium text-gray-500 hover:text-gray-900 dark:text-white/45 dark:hover:text-white [&::-webkit-details-marker]:hidden"
          data-testid="launch-type-more-toggle"
        >
          <ChevronDown size={12} className="transition-transform group-open:rotate-180" aria-hidden />
          {secondaryActive ? "Other launch types" : "More launch types (Flat / Fair)"}
        </summary>
        <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Other launch types">
          <Link
            href={hrefFor("flat")}
            aria-current={active === "flat" ? "page" : undefined}
            data-testid="launch-type-flat"
            className={pill + " " + (active === "flat" ? pillOn : pillIdle)}
            title="Just the token · add liquidity later · $1 launch fee"
          >
            <Sparkles size={12} className="text-orange-500" aria-hidden /> Flat
            <span className="font-normal text-gray-400 dark:text-white/40">· $1</span>
          </Link>
          <Link
            href={hrefFor("fair")}
            aria-current={active === "fair" ? "page" : undefined}
            data-testid="launch-type-fair"
            className={pill + " " + (active === "fair" ? pillOn : pillIdle)}
            title="69-minute fair launch · same price for everyone · $1 launch fee"
          >
            <Scale size={12} className="text-green-500" aria-hidden /> Fair
            <span className="font-normal text-gray-400 dark:text-white/40">· $1</span>
          </Link>
        </div>
      </details>
    </div>
  );
}
