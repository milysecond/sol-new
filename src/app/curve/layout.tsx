import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Launch a token on a bonding curve — sol.new",
  description:
    "Launch a Solana token on a Meteora bonding curve in one tap. Tradable instantly, graduates to a Meteora pool at 42.069 SOL, with 60s anti-sniper protection. Passkey wallet, no seed phrase.",
  path: "/curve",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
