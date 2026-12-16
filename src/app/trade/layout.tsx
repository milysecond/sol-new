import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { TerminalShell } from "@/components/terminal/terminal-shell";

export const metadata: Metadata = pageMeta({
  title: "Trade Solana tokens with USDC — sol.new",
  description:
    "Trending, new and tokenized stocks on Solana. Live charts, trades and holders. Buy with USDC and sell to USDC from Phantom, Solflare or Backpack.",
  path: "/trade",
});

export default function TradeLayout({ children }: { children: React.ReactNode }) {
  return <TerminalShell>{children}</TerminalShell>;
}
