import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Buy SOL or USDC with Stripe | sol.new",
  description:
    "Deeplink straight into Stripe checkout to buy SOL or USDC on Solana with Apple Pay or card (US & EU), sent to your sol.new wallet.",
  path: "/ramp",
});

export default function RampLayout({ children }: { children: React.ReactNode }) {
  return children;
}
