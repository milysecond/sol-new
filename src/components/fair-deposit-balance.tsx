"use client";

import { useHideBalances } from "@/lib/privacy";
import type { FairQuoteSymbol } from "@/lib/fair-launch";

/** SOL kept aside for tx fees / ATA rent when using Max on a SOL pool. */
export const FAIR_SOL_MAX_FEE_BUFFER = 0.01;

function floorTo(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.floor(n * f + 1e-9) / f;
}

/** Amount the Max button fills: full USDC balance, or SOL balance minus a fee buffer. */
export function fairMaxDeposit(quoteSym: FairQuoteSymbol, bal: number | null): number | null {
  if (bal === null || !Number.isFinite(bal)) return null;
  if (quoteSym === "USDC") return floorTo(Math.max(0, bal), 6);
  return floorTo(Math.max(0, bal - FAIR_SOL_MAX_FEE_BUFFER), 4);
}

export function formatFairMaxInput(quoteSym: FairQuoteSymbol, max: number): string {
  if (quoteSym === "USDC") return max.toFixed(2);
  return String(max);
}

/** "Balance: 12.50 USDC" (+ "≈ $12.50") or "Balance: 0.072 SOL", with a Max quick-fill button. */
export function FairDepositBalance({
  quoteSym,
  balance,
  onMax,
  disabled,
}: {
  quoteSym: FairQuoteSymbol;
  /** Wallet balance of the pool's quote currency (null while loading). */
  balance: number | null;
  onMax: (value: string) => void;
  disabled?: boolean;
}) {
  const [hide] = useHideBalances();
  const isUsdc = quoteSym === "USDC";
  const max = fairMaxDeposit(quoteSym, balance);
  const text =
    balance === null
      ? "…"
      : hide
        ? "••••"
        : isUsdc
          ? balance.toFixed(2) + " USDC"
          : balance.toFixed(balance < 1 ? 3 : 2) + " SOL";
  return (
    <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-white/50 min-w-0">
      <span className="font-mono truncate" data-testid="fair-quote-balance">
        Balance: {text}
        {isUsdc && balance !== null && !hide ? (
          <span className="text-gray-400 dark:text-white/30">{" ≈ $" + balance.toFixed(2)}</span>
        ) : null}
      </span>
      <button
        type="button"
        onClick={() => max !== null && onMax(formatFairMaxInput(quoteSym, max))}
        disabled={disabled || max === null || max <= 0}
        className="text-[11px] font-semibold uppercase px-2 py-0.5 rounded-md bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-500/20 disabled:opacity-40 transition cursor-pointer disabled:cursor-not-allowed"
      >
        Max
      </button>
    </div>
  );
}
