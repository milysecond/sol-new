import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMeta({
  title: "Meme maker — sol.new",
  description:
    "Make a meme from thousands of blanks, then turn it into an NFT or launch it as a Solana token in one tap.",
  path: "/memes",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
