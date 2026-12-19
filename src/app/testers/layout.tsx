import type { Metadata } from "next";

export const dynamic = "force-dynamic";

const TITLE = "Test sol.new, get rewarded";
const DESCRIPTION =
  "Help test sol.new and get rewarded. Share your passkey wallet, your reward wallet, feedback, and a short video of you testing.";
const URL = "https://sol.new/testers";
const IMAGE = {
  url: "https://sol.new/testers/opengraph-image",
  width: 1200,
  height: 630,
  alt: "Test sol.new, get rewarded — sol.new testers",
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

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
