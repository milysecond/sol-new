"use client";

import Link from "next/link";
import { Sparkles, TrendingUp } from "lucide-react";
import { btnSecondary } from "@/lib/ui-buttons";
import { SolUsd } from "@/components/sol-balance";
import { CURVE_LAUNCH_SOL } from "@/lib/curve-launch";

/**
 * Flat vs Curve picker shown at the top of /create and /curve.
 * Flat (/create): plain SPL token, LP added later on /pool, sol.new pays rent.
 * Curve (/curve): token + Meteora bonding curve in one tx, tradable instantly.
 */
export function LaunchTypeChoice({ active }: { active: "flat" | "curve" }) {
  const card = `${btnSecondary} !whitespace-normal !rounded-2xl !justify-start !items-start flex-col text-left !gap-0.5 py-2.5 w-full`;
  const on = "!border-orange-400 !bg-orange-500/10 ring-1 ring-orange-400/40";
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Launch type" data-testid="launch-type">
      <Link
        href="/create"
        role="radio"
        aria-checked={active === "flat"}
        data-testid="launch-type-flat"
        className={`${card} ${active === "flat" ? on : ""}`}
      >
        <span className="inline-flex items-center gap-1.5 text-sm font-bold">
          <Sparkles size={14} className="text-orange-500" aria-hidden /> Flat
        </span>
        <span className="text-[11px] font-normal leading-snug text-gray-500 dark:text-white/50">
          Just the token · add liquidity later · free, sol.new pays
        </span>
      </Link>
      <Link
        href="/curve"
        role="radio"
        aria-checked={active === "curve"}
        data-testid="launch-type-curve"
        className={`${card} ${active === "curve" ? on : ""}`}
      >
        <span className="inline-flex items-center gap-1.5 text-sm font-bold">
          <TrendingUp size={14} className="text-orange-500" aria-hidden /> Curve
        </span>
        <span className="text-[11px] font-normal leading-snug text-gray-500 dark:text-white/50">
          Tradable instantly · ~{CURVE_LAUNCH_SOL} SOL
          <SolUsd sol={CURVE_LAUNCH_SOL} />
        </span>
      </Link>
    </div>
  );
}
