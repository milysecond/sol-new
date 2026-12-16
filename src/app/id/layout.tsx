import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Get your .sol Domain — sol.new",
    description:
      "Register your .sol domain on Solana. Your identity on-chain. Paid in USDC.",
    path: "/id",
  }),
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
