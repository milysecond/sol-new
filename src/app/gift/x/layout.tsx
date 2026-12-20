import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Audit H3: render per request so Next.js stamps the CSP nonce on its scripts.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "X (@handle) Gifts — sol.new",
  description:
    "Send SOL, USDC, or any SPL token to any @X handle. Claim with Sign in with X into a Face ID passkey wallet or any Solana address.",
  path: "/gift/x",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
