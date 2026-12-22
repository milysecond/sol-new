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
      className={`inline-flex items-center justify-center gap-1 rounded-full px-2 sm:px-2.5 min-h-[28px] sm:min-h-[32px] text-[11px] sm:text-xs font-semibold tracking-wide transition-all cursor-pointer touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60 ${
        active ? activeCls : `text-zinc-500 dark:text-zinc-400 ${hoverCls}`
      }`}
    >
      {active && (
        <span
          aria-hidden
          className={`h-1.5 w-1.5 rounded-full ${
            target === "devnet" ? "bg-amber-400" : "bg-emerald-300"
          }`}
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
          ? "border-amber-500/35 bg-zinc-900/[0.04] dark:border-amber-400/25 dark:bg-[#13101e]"
          : "border-zinc-900/12 bg-zinc-900/[0.04] dark:border-white/[0.12] dark:bg-[#13101e]"
      } ${className}`}
    >
      {seg(
        "devnet",
        "Test",
        isTest,
        "bg-zinc-950 text-white dark:bg-[#231f33] dark:text-white shadow-sm ring-1 ring-inset ring-amber-400/40",
        "hover:bg-zinc-900/[0.06] hover:text-zinc-900 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200",
      )}
      {seg(
        "mainnet",
        "Live",
        !isTest,
        "bg-violet-600 text-white shadow-[0_0_14px_rgba(124,58,237,0.42)] ring-1 ring-inset ring-white/15",
        "hover:bg-violet-500/10 hover:text-violet-700 dark:hover:text-violet-300",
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
      className="border-b border-zinc-900/10 bg-zinc-100/95 text-zinc-900 dark:border-white/[0.08] dark:bg-[#0f0d17]/95 dark:text-zinc-100"
    >
      <div className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-2 px-3 sm:px-5 lg:px-6 py-1 min-h-[40px]">
        <p className="flex min-w-0 items-center gap-2 text-xs sm:text-[13px] leading-tight">
          <span aria-hidden className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
          </span>
          <span className="truncate">
            <strong className="font-semibold text-zinc-950 dark:text-white">Test mode</strong>
            <span className="text-zinc-600 dark:text-zinc-400">
              <span className="hidden sm:inline"> · Solana Devnet — play money, no real funds</span>
              <span className="sm:hidden"> · play money</span>
            </span>
          </span>
        </p>
        <button
          type="button"
          onClick={() => setNetwork("mainnet")}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-zinc-950 hover:bg-zinc-800 dark:bg-violet-600 dark:hover:bg-violet-500 px-2.5 sm:px-3 h-7 text-[11px] sm:text-xs font-semibold text-white shadow-sm dark:shadow-[0_0_16px_rgba(124,58,237,0.35)] ring-1 ring-inset ring-white/15 active:scale-[0.98] transition cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
          Switch to Live
        </button>
      </div>
    </div>
  );
}
