import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Sign-in link — sol.new",
    description: "Open your sol.new sign-in link to continue.",
    path: "/magic",
  }),
  robots: { index: false, follow: false },
};

// Audit H3: render per request so Next.js stamps the CSP nonce on its scripts.
export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
