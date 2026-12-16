import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Send SOL & tokens — sol.new Wallet",
    description: "Send SOL, USDC, and tokens from your passkey wallet.",
    path: "/wallet/send",
  }),
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
