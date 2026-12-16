import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Claim curve fees — sol.new",
    description:
      "Claim sol.new bonding-curve partner fees into the multisig vault.",
    path: "/claim-fees",
  }),
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
