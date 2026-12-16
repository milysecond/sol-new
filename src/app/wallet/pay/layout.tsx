import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Request payment — sol.new Wallet",
    description: "Create a payment request link or QR from your sol.new wallet.",
    path: "/wallet/pay",
  }),
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
