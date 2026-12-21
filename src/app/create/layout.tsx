import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Launch a token on a bonding curve — sol.new",
  description:
    "Launch a Solana token on a Meteora bonding curve for free. Tradable instantly on Jupiter, Photon, Axiom and GMGN, graduates to Meteora at 42.069 SOL. Flat and Fair launches one tap away.",
  path: "/create",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
