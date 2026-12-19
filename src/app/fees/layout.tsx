import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Fees — launch costs for Flat, Curve & Fair | sol.new",
  description:
    "Every sol.new token launch is free. See what sol.new sponsors for Flat, Curve, and Fair launches in SOL and live USD, plus ongoing fees.",
  path: "/fees",
});

export default function FeesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
