import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Test sol.new — tester form",
  description: "Help test sol.new and get rewarded. Share your passkey wallet, feedback, and a short testing video.",
  path: "/testers",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
