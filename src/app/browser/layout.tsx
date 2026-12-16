import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Open in your browser — sol.new",
    description: "Continue in Safari or Chrome to use your passkey wallet on sol.new.",
    path: "/browser",
  }),
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
