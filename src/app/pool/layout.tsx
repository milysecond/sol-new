import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Create a liquidity pool on Meteora — sol.new",
  description:
    "Launch a Meteora DAMM v2 liquidity pool for your token. Pick the quote token, set the starting price and sign with your passkey.",
  path: "/pool",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
