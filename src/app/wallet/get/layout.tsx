import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Receive crypto — sol.new Wallet",
    description: "Your sol.new wallet address and QR code to receive SOL and tokens.",
    path: "/wallet/get",
  }),
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
