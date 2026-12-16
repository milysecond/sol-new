import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Your tokens — sol.new Wallet",
    description: "See the tokens you created and launched from your sol.new wallet.",
    path: "/wallet/token",
  }),
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
