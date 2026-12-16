import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Subscriptions · sol.new",
    description:
      "Credits and on-chain USDC subscription plans for sol.new.",
    path: "/sub",
  }),
};

export default function SubLayout({ children }: { children: React.ReactNode }) {
  return children;
}
