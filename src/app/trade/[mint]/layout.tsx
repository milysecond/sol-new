import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ mint: string }> }): Promise<Metadata> {
  const { mint } = await params;
  const short = mint.length > 10 ? mint.slice(0, 4) + "…" + mint.slice(-4) : mint;
  return {
    ...pageMeta({
      title: "Trade " + short + " with USDC — sol.new",
      description: "Live chart, latest trades and top holders. Buy with USDC or sell to USDC from your own wallet.",
      path: "/trade/" + mint,
      image: "https://sol.new/og/page?path=%2Ftrade",
    }),
    robots: { index: false, follow: true },
  };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
