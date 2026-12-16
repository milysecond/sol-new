import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Your multisigs — sol.new Wallet",
    description: "Shared Squads wallets you are a member of, in your sol.new wallet.",
    path: "/wallet/multisig",
  }),
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
