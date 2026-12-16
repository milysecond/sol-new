import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Are passkeys safe from quantum computers? — sol.new",
  description:
    "A simple guide: passkeys aren't quantum-safe yet, but no quantum computer can break them today, and safer locks are on the way. Also what it means for your Solana wallet.",
  path: "/quantum",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
