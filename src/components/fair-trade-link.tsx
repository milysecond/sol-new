"use client";

import { ArrowLeftRight, ExternalLink } from "lucide-react";
import {
  fairTradeLink,
  type FairTradeNetwork,
  type FairTradeQuote,
} from "@/lib/fair-trade-link";

interface Props {
  mint: string;
  quoteSymbol?: FairTradeQuote | string | null;
  network?: FairTradeNetwork | string | null;
  graduated: boolean;
}

/** Prominent Trade card shown once a Fair pool has graduated to Raydium. */
export function FairTradeCard({
  mint,
  quoteSymbol,
  network,
  graduated,
}: Props) {
  if (!graduated) return null;
  const t = fairTradeLink({ mint, quoteSymbol, network, graduated });
  const quote = quoteSymbol === "USDC" ? "USDC" : "SOL";
  return (
    <div
      data-testid="fair-trade-card"
      className="bg-green-500/5 border border-green-500/30 rounded-2xl p-4 space-y-2.5"
    >
      <h2 className="font-semibold text-sm flex items-center gap-1.5">
        <ArrowLeftRight size={14} className="text-green-500" /> Graduated to
        Raydium
      </h2>
      <p className="text-xs text-gray-500 dark:text-white/40">
        {"Liquidity is live in a " +
          quote +
          " pool. Buy or sell this token any time."}
      </p>
      <a
        href={t.href}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="fair-trade-button"
        className="w-full inline-flex items-center justify-center gap-2 bg-green-600 hover:bg-green-500 text-white font-semibold rounded-xl px-4 py-3 transition text-sm"
      >
        {t.label} <ExternalLink size={14} />
      </a>
    </div>
  );
}

/** Small Trade pill for the token header row. Always available; notes when trading isn't live yet. */
export function FairTradeHeaderLink({
  mint,
  quoteSymbol,
  network,
  graduated,
}: Props) {
  const t = fairTradeLink({ mint, quoteSymbol, network, graduated });
  return (
    <a
      href={t.href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="fair-trade-header-link"
      title={graduated ? t.label : t.label + " (available after graduation)"}
      className={
        "inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border transition " +
        (graduated
          ? "border-green-500/40 bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-500/20"
          : "border-black/10 dark:border-white/10 text-gray-500 dark:text-white/50 hover:border-green-400/50")
      }
    >
      <ArrowLeftRight size={12} /> Trade
      <ExternalLink size={10} />
    </a>
  );
}
