import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Manage your Solana token — sol.new",
  description:
    "Edit your token's name, ticker, logo and socials, mint more supply, or revoke authorities and lock metadata. Free: sol.new pays the network costs.",
  path: "/manage",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
