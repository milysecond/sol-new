"use client";

import { useNetwork, type Network } from "@/lib/network";

/**
 * Always-visible Test | Live segmented switch (header).
 * Both options are shown at all times so it reads as a switch, not a status badge.
 */
export function NetworkSwitch({ className = "" }: { className?: string }) {
  const { network, setNetwork } = useNetwork();
  const isTest = network === "devnet";

  const seg = (target: Network, label: string, active: boolean, activeCls: string, hoverCls: string) => (
    <button
      type="button"
      aria-pressed={active}
      aria-label={
        target === "devnet"
          ? "Test mode (Solana Devnet, play money)"
          : "Live mode (Solana Mainnet, real funds)"
      }
      title={active ? `You are on ${label}` : `Switch to ${label}`}
      onClick={() => setNetwork(target)}
      className={`inline-flex items-center justify-center gap-1 rounded-full px-2 sm:px-2.5 min-h-[28px] sm:min-h-[32px] text-[11px] sm:text-xs font-semibold tracking-wide transition-colors cursor-pointer touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60 ${
        active ? activeCls : `text-gray-500 dark:text-white/50 ${hoverCls}`
      }`}
    >
      {active && (
        <span
          aria-hidden
          className={`h-1.5 w-1.5 rounded-full ${target === "devnet" ? "bg-amber-500" : "bg-emerald-500"}`}
        />
      )}
      {label}
    </button>
  );

  return (
    <div
      role="group"
      aria-label="Network: Test or Live"
      data-network-switch={network}
      className={`inline-flex shrink-0 items-center rounded-full border p-0.5 transition-colors ${
        isTest
          ? "border-amber-500/50 bg-amber-500/10"
          : "border-black/10 dark:border-white/15 bg-black/[0.03] dark:bg-white/[0.05]"
      } ${className}`}
    >
      {seg(
        "devnet",
        "Test",
        isTest,
        "bg-amber-400 text-amber-950 shadow-sm",
        "hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300",
      )}
      {seg(
        "mainnet",
        "Live",
        !isTest,
        "bg-emerald-500 text-white shadow-sm",
        "hover:bg-emerald-500/15 hover:text-emerald-700 dark:hover:text-emerald-300",
      )}
    </div>
  );
}

/**
 * Prominent Test-mode bar shown under the header whenever the app is on Devnet,
 * with a one-click "Switch to Live" action.
 */
export function TestModeBanner() {
  const { network, setNetwork } = useNetwork();
  if (network !== "devnet") return null;

  return (
    <div
      role="status"
      data-testid="test-mode-banner"
      className="border-b border-amber-500/25 bg-amber-50 text-amber-950 dark:border-amber-400/20 dark:bg-amber-500/[0.12] dark:text-amber-100"
    >
      <div className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-2 px-3 sm:px-5 lg:px-6 py-1 min-h-[40px]">
        <p className="flex min-w-0 items-center gap-2 text-xs sm:text-[13px] leading-tight">
          <span aria-hidden className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
          </span>
          <span className="truncate">
            <strong className="font-semibold">Test mode</strong>
            <span className="text-amber-900/80 dark:text-amber-100/80">
              <span className="hidden sm:inline"> · Solana Devnet — play money, no real funds</span>
              <span className="sm:hidden"> · play money</span>
            </span>
          </span>
        </p>
        <button
          type="button"
          onClick={() => setNetwork("mainnet")}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 sm:px-3 h-7 text-[11px] sm:text-xs font-semibold text-white shadow-sm ring-1 ring-inset ring-emerald-700/20 hover:bg-emerald-500 active:scale-[0.98] transition cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-200" />
          Switch to Live
        </button>
      </div>
    </div>
  );
}
