import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Get started · sol.new",
    description:
      "Create a Face ID Solana wallet in seconds. Then gift, swap, or stake — your first real win on sol.new.",
    path: "/onboard",
  }),
  robots: { index: true, follow: true },
};

export default function OnboardLayout({ children }: { children: React.ReactNode }) {
  return children;
}
