import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Virtual card for Apple Pay & Google Pay — sol.new",
  description:
    "Get a virtual card tied to your sol.new wallet. Top it up, add it to Apple Pay or Google Pay, and pay anywhere cards work.",
  path: "/card",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
