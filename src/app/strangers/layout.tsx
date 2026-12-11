import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Strict nonce CSP (src/lib/csp.ts) needs a per-request render.
export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Strangers — talk to a random stranger on sol.new",
  description:
    "Omegle-style 1-on-1 chat with a random stranger. Text or video. No downloads, no installs, no passwords, no login. Free.",
  path: "/strangers",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
