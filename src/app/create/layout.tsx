import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Create a Solana token — sol.new",
  description:
    "Make an SPL token with name, ticker, logo, supply, decimals and socials. No bonding curve, no LP. Free: sol.new pays the network costs.",
  path: "/create",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
