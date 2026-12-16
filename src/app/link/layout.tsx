import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Short links — sol.new",
    description:
      "Create short sol.new/link/… links. Random codes free; custom codes 0.01 SOL.",
    path: "/link",
  }),
};

export default function LinkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
