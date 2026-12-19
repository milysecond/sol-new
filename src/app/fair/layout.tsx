import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Fair — 69-minute fair launch on Solana | sol.new",
  description:
    "Free 69-minute fair launch on Solana. Same price for everyone, zero snipers. 84% pro-rata to buyers, 15% + 95% of raised SOL to Raydium LP, and 1% to the creator.",
  path: "/fair",
});

export default function FairLayout({ children }: { children: React.ReactNode }) {
  return children;
}
