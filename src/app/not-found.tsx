import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";
import { NotFunded404 } from "@/components/NotFunded404";

const TITLE = "404 Not Funded — sol.new";
const DESCRIPTION =
  "This page is not funded. The wallet is empty, but you can still launch a token on sol.new.";
const OG_IMAGE = "https://sol.new/og/not-funded";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: true },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    siteName: "sol.new",
    type: "website",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: TITLE }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    creator: "@soldotnew",
    images: [OG_IMAGE],
  },
};

export default function NotFound() {
  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 flex flex-col items-center justify-center px-6 py-10 text-center">
        <NotFunded404 />
      </main>
    </div>
  );
}
