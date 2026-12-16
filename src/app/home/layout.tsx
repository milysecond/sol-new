import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  ...pageMeta({
    title: "sol.new — Create anything on Solana",
    description:
      "Tokens, NFTs, wallets, payments, stake, earn, and fair draws. Face ID. Ready in seconds.",
    path: "/home",
  }),
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
