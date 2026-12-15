import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "How a liquidity pool sets a price — sol.new",
  description:
    "A liquidity pool is a jar of tokens and money. Fill it, buy pretend tokens, and watch the constant-product price (x × y = k) move. No real money.",
  path: "/amm-demo",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
