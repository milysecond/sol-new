import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/lib/wallet-context";
import { NetworkProvider } from "@/lib/network";
import { ThemeProvider } from "@/lib/theme-context";
import { PodPlayerProvider } from "@/lib/pod-player";
import { AppToaster } from "@/components/app-toaster";
import { SfxBridge } from "@/components/sfx-bridge";
import { InstallPrompt } from "@/components/install-prompt";
import { PushPrompt } from "@/components/push-prompt";
import { SiteFooter } from "@/components/site-footer";
import { WalletBrowserTitle } from "@/components/wallet-browser-title";
import { RouteTransition } from "@/components/route-transition";
import { BackNav } from "@/components/back-nav";
import { DeepLinkGuard } from "@/components/deep-link-guard";
import { LegacyWalletNotice } from "@/components/legacy-wallet-notice";
import { WalletPageGaGuard } from "@/components/wallet-page-ga-guard";
import { safeJsonLd } from "@/lib/safe-json-ld";
import { DEEPLINK_SCRIPT, gaScript, SW_SCRIPT, THEME_SCRIPT } from "@/lib/csp";
import { SolanaConnectorProvider } from "@/components/solana-connector-provider";
import { ExternalWalletBridge } from "@/components/external-wallet-bridge";
import { MotionProvider } from "@/components/motion-provider";

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bricolage",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  display: "swap",
  weight: ["400", "500"],
  variable: "--font-jetbrains",
});

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7fa" },
    { media: "(prefers-color-scheme: dark)", color: "#07060b" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Allow pinch-zoom for accessibility (a11y) while still feeling native
  maximumScale: 5,
};

export const metadata: Metadata = {
  metadataBase: new URL("https://sol.new"),
  title: "sol.new — Tokens, NFTs, and wallets on Solana",
  description: "The fastest way to create tokens, NFTs, wallets, payments, and DAOs on Solana. Passkey-secured, low fees. Start in seconds.",
  // Do NOT set a global canonical here — it made every route claim
  // canonical https://sol.new/ and GSC treated /token, /wallet, etc. as duplicates.
  // Each page sets its own alternates.canonical (home does so below via page metadata).
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "sol.new",
  },
  icons: {
    icon: [
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    title: "sol.new — Tokens, NFTs, and wallets on Solana",
    description: "The fastest way to create tokens, NFTs, wallets, payments, and DAOs on Solana. Passkey-secured, low fees. Start in seconds.",
    url: "https://sol.new",
    siteName: "sol.new",
    type: "website",
    // Image from src/app/opengraph-image.tsx (dynamic dark brand card)
  },
  twitter: {
    card: "summary_large_image",
    title: "sol.new — Tokens, NFTs, and wallets on Solana",
    description: "The fastest way to create tokens, NFTs, wallets, payments, and DAOs on Solana. Passkey-secured, low fees.",
    creator: "@soldotnew",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: DEEPLINK_SCRIPT,
          }}
        />
        {/* viewport also exported above; keep cover for PWA / notched devices */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: safeJsonLd({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "Organization",
                  "@id": "https://sol.new/#organization",
                  name: "sol.new",
                  url: "https://sol.new",
                  logo: "https://sol.new/icon-512.png",
                  sameAs: ["https://x.com/soldotnew", "https://t.me/soldotnew", "https://www.tiktok.com/@soldotnew"],
                },
                {
                  "@type": "WebSite",
                  "@id": "https://sol.new/#website",
                  url: "https://sol.new",
                  name: "sol.new",
                  description:
                    "The fastest way to create tokens, NFTs, wallets, payments, and DAOs on Solana. Passkey-secured, no installs.",
                  publisher: { "@id": "https://sol.new/#organization" },
                },
                {
                  "@type": "SoftwareApplication",
                  name: "sol.new",
                  url: "https://sol.new",
                  applicationCategory: "FinanceApplication",
                  operatingSystem: "Web",
                  description:
                    "Create Solana tokens, NFTs, multisig wallets, and payment links in seconds. Passkey-secured (Face ID / Touch ID) — no seed phrases, no installs, no signup.",
                  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
                  publisher: { "@id": "https://sol.new/#organization" },
                },
              ],
            }),
          }}
        />

        {/* GA loads only off wallet pages (audit H3); see src/lib/csp.ts */}
        {gaScript() && <script dangerouslySetInnerHTML={{ __html: gaScript() }} />}
      </head>
      <body className={`${bricolage.variable} ${bricolage.className} ${jetbrains.variable} antialiased`}>
        <ThemeProvider>
        <MotionProvider>
        <NetworkProvider>
          <WalletProvider>
            <SolanaConnectorProvider>
              <ExternalWalletBridge />
              <WalletBrowserTitle />
              <PodPlayerProvider>
                <div className="min-h-screen flex flex-col overflow-x-clip">
                  <LegacyWalletNotice />
                  <div className="flex-1 flex flex-col min-h-0">
                    <BackNav>
                      <RouteTransition>{children}</RouteTransition>
                    </BackNav>
                  </div>
                  <SiteFooter />
                </div>
              </PodPlayerProvider>
            </SolanaConnectorProvider>
          </WalletProvider>
        </NetworkProvider>
          <AppToaster />
          <SfxBridge />
        </MotionProvider>
        </ThemeProvider>
        <InstallPrompt />
        <PushPrompt />
        <DeepLinkGuard />
        <WalletPageGaGuard />
        <script
          dangerouslySetInnerHTML={{
            __html: SW_SCRIPT,
          }}
        />
      </body>
    </html>
  );
}
