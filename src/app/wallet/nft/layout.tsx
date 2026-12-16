import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Your NFTs — sol.new Wallet",
    description: "See the NFTs in your sol.new passkey wallet.",
    path: "/wallet/nft",
  }),
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
