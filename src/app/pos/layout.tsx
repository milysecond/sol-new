import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  ...pageMeta({
    title: "POS — Point of sale · sol.new",
    description:
      "Charge customers with Solana Pay QR. Tips, USDC or SOL, live payment confirm.",
    path: "/pos",
  }),
};

export default function PosLayout({ children }: { children: React.ReactNode }) {
  return children;
}
