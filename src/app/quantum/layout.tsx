import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Are passkeys quantum resistant? ML-DSA explained — sol.new",
  description:
    "Plain-language guide: why today's passkeys (and Solana wallets) aren't quantum resistant, what ML-DSA is, how much bigger its keys and signatures are, and where post-quantum work stands.",
  path: "/quantum",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
