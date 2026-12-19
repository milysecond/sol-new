import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Fair Launches — live 69-minute fair launches on Solana | sol.new",
  description:
    "Browse live and ended Fair launches on sol.new. See countdowns, SOL raised in live USD, and join any 69-minute fair launch where everyone pays the same price.",
  path: "/fair/launches",
});

export default function FairLaunchesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
