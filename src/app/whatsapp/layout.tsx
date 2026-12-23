import type { Metadata } from "next";

export const dynamic = "force-dynamic";

const TITLE = "sol.new on WhatsApp — Wallet, Gifts & Token Launches in Chat";
const DESCRIPTION =
  "Check Solana balances, send SOL & USDC, create gift links, and launch Meteora Curve tokens for 0 SOL — right inside WhatsApp.";
const URL = "https://sol.new/whatsapp";
const IMAGE = {
  url: "https://sol.new/whatsapp/opengraph-image",
  width: 1200,
  height: 630,
  alt: "sol.new on WhatsApp — Wallet, Gifts & Token Launches in Chat",
};

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: URL,
    siteName: "sol.new",
    type: "website",
    images: [IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    creator: "@soldotnew",
    images: [IMAGE],
  },
};

export default function WhatsAppLayout({ children }: { children: React.ReactNode }) {
  return children;
}
