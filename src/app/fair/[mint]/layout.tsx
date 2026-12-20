import type { Metadata } from "next";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ mint: string }>;
}): Promise<Metadata> {
  const { mint } = await params;
  const shortMint = mint.length > 12 ? mint.slice(0, 6) + "…" + mint.slice(-4) : mint;
  const title = "Fair Pool " + shortMint + " | sol.new";
  const description =
    "69-minute uniform-price fair launch on Solana. 50% pro-rata to buyers, 47.5% + 95% of raised SOL to Meteora LP, 2.5% to the creator.";
  const url = "https://sol.new/fair/" + mint;
  const ogImage = "https://sol.new/og/page?path=%2Ffair";

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: "sol.new",
      type: "website",
      images: [{ url: ogImage, width: 1200, height: 630, alt: "Fair launch on sol.new" }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}

export default function FairMintLayout({ children }: { children: React.ReactNode }) {
  return children;
}
