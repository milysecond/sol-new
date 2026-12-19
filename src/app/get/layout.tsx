import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Get funds — sol.new",
  description:
    "Fund your sol.new wallet: receive SOL or USDC on-chain, buy SOL or USDC with Stripe (US & EU), or buy A$5 site credits.",
  path: "/get",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
