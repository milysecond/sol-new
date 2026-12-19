import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Fair — 69-minute fair launch on Solana | sol.new",
  description:
    "69-minute fair launch. Same price for everyone. Zero snipers. 1B supply, 85% pro-rata to buyers, 15% + 95% of raised SOL to Raydium CPMM LP.",
  path: "/fair",
});

export default function FairLayout({ children }: { children: React.ReactNode }) {
  return children;
}
