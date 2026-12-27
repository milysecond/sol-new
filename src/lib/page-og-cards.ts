import type { OgAccent } from "@/lib/og";

/**
 * Per-page link-preview cards for static pages that have no colocated
 * opengraph-image.tsx. Rendered by /og/page?path=<route> with the shared
 * branded featureOgImage card. pageMeta() picks these up automatically.
 */
export type PageOgCard = {
  eyebrow: string;
  title: string;
  subtitle: string;
  cta?: string;
  accent?: OgAccent;
};

export const PAGE_OG_CARDS: Record<string, PageOgCard> = {
  // Fair launch
  "/fair/launches": { eyebrow: "Fair Launches", title: "Live fair launches. Same price for everyone.", subtitle: "Browse live and ended 69-minute Fair launches: countdowns, SOL raised in live USD, and one tap to join.", cta: "Browse launches", accent: "green" },
  "/fair": { eyebrow: "Fair", title: "69-minute fair launch. Same price for everyone.", subtitle: "Zero snipers. 50% pro-rata to buyers, 47.5% Meteora LP, 2.5% to creator. $1 to launch.", cta: "Launch Fair", accent: "green" },

  // Discover / info
  "/fees": { eyebrow: "Fees", title: "Curve launches free. Flat & Fair $1.", subtitle: "Flat, Curve and Fair launch costs in SOL and live USD. Ongoing fees explained.", cta: "See fees", accent: "green" },
  "/trade": { eyebrow: "Trade", title: "Trade Solana tokens with USDC", subtitle: "Trending, new and tokenized stocks. Live charts, trades and holders. Your wallet signs every trade.", cta: "Open the terminal", accent: "purple" },
  "/card": { eyebrow: "Virtual card", title: "A card for Apple Pay & Google Pay", subtitle: "Get a virtual card with your sol.new wallet. Top it up and tap to pay anywhere.", cta: "Get your card", accent: "pink" },
  "/quantum": { eyebrow: "Quantum", title: "Are passkeys quantum-safe?", subtitle: "Not yet. But you're safe today. A simple guide to passkeys, quantum computers and ML-DSA.", cta: "Read the guide", accent: "cyan" },
  "/changelog": { eyebrow: "Changelog", title: "What's new on sol.new", subtitle: "New features, fixes, and improvements. Public release history.", cta: "See updates", accent: "blue" },
  "/compare": { eyebrow: "Compare", title: "sol.new vs launchpads", subtitle: "How sol.new compares for launching tokens, minting NFTs, staking, and wallets.", cta: "Compare", accent: "purple" },
  "/docs": { eyebrow: "Docs", title: "Docs & guides", subtitle: "Create tokens, mint NFTs, set up multisig, and accept payments. Simple guides.", cta: "Read the docs", accent: "blue" },
  "/onboard": { eyebrow: "Get started", title: "Your wallet in Face ID", subtitle: "Create a passkey Solana wallet in seconds. Then gift, swap, or stake.", cta: "Get started", accent: "pink" },
  "/clip": { eyebrow: "iPhone App Clip", title: "sol.new — no install", subtitle: "Open the full sol.new experience from a QR or NFC tag. Wallet, swap, gifts, POAPs.", cta: "Scan and go", accent: "purple" },
  "/privacy": { eyebrow: "Privacy", title: "Privacy policy", subtitle: "What sol.new collects, what it stores, and what stays on your device.", cta: "Read policy", accent: "green" },
  "/terms": { eyebrow: "Terms", title: "Terms of use", subtitle: "The terms for using sol.new.", cta: "Read terms", accent: "blue" },
  "/mascot": { eyebrow: "Sollybot", title: "Meet Sollybot, the sol.new mascot", subtitle: "Official 3D purple kangaroo mascot. Turnaround sheet, flat 2D icon, locked colour palette, and brand rules.", cta: "Meet Sollybot", accent: "purple" },
  "/starter": { eyebrow: "Starter", title: "New to Solana? Start here", subtitle: "Wallet, first SOL, safety, and next steps. A friendly welcome path.", cta: "Start here", accent: "green" },
  "/home": { eyebrow: "Home", title: "Create anything on Solana", subtitle: "Tokens, NFTs, wallets, payments, stake, earn, and fair draws. No seed phrases.", cta: "Explore", accent: "purple" },
  "/welcome": { eyebrow: "Welcome", title: "Tokens, NFTs & wallets", subtitle: "The fastest way to create tokens, NFTs, wallets, payments, and DAOs on Solana.", cta: "Start in seconds", accent: "purple" },
  "/whats-new": { eyebrow: "What's new", title: "Latest token launches", subtitle: "The newest tokens launched on sol.new, going live in real time.", cta: "See launches", accent: "orange" },
  "/traction": { eyebrow: "Traction", title: "Daily activity", subtitle: "Daily signups and product activity on sol.new. All timestamps in UTC.", cta: "See numbers", accent: "green" },
  "/news": { eyebrow: "News", title: "Solana & crypto news", subtitle: "The latest headlines from top sources, refreshed continuously.", cta: "Read news", accent: "blue" },
  "/pods": { eyebrow: "Podcasts", title: "Solana & crypto podcasts", subtitle: "A hand-picked list of the top shows, on Spotify, Apple Podcasts, or YouTube.", cta: "Listen", accent: "pink" },
  "/strangers": { eyebrow: "Strangers", title: "Talk to a random stranger", subtitle: "Get matched with someone new on sol.new and start a conversation.", cta: "Meet someone", accent: "pink" },
  "/gallery": { eyebrow: "Gallery", title: "Orbit launched tokens", subtitle: "A spherical gallery of tokens launched on sol.new. Drag to orbit, click to open.", cta: "Open gallery", accent: "purple" },

  // Create
  "/create": { eyebrow: "Curve launch", title: "Launch on a bonding curve", subtitle: "Free launch. Tradable instantly, graduates to Meteora at 42.069 SOL.", cta: "Launch now", accent: "orange" },
  "/curve": { eyebrow: "Curve launch", title: "Launch on a bonding curve", subtitle: "Tradable instantly on a Meteora bonding curve. Passkey wallet, no seed phrase.", cta: "Launch now", accent: "orange" },
  "/pool": { eyebrow: "Create pool", title: "Liquidity pool on Meteora", subtitle: "Launch a Meteora DAMM v2 pool for your token. Pick the quote and starting price.", cta: "Create pool", accent: "cyan" },
  "/manage": { eyebrow: "Manage token", title: "Manage your token", subtitle: "Edit name, logo and socials, mint more, or revoke authorities. Free.", cta: "Manage", accent: "orange" },
  "/claim-fees": { eyebrow: "Claim fees", title: "Claim your curve fees", subtitle: "Claim sol.new bonding-curve partner fees into the multisig vault.", cta: "Claim fees", accent: "green" },
  "/creator/edit": { eyebrow: "Creator", title: "Edit your creator profile", subtitle: "Update your creator profile, links, and socials on sol.new.", cta: "Edit profile", accent: "orange" },

  // Tools
  "/message": { eyebrow: "Sign message", title: "Sign a message", subtitle: "Sign a message with your wallet, or verify someone else's signature.", cta: "Sign or verify", accent: "blue" },
  "/link": { eyebrow: "Links", title: "Short links", subtitle: "Turn any URL into a short sol.new/link/… URL. Random codes are free.", cta: "Shorten a link", accent: "cyan" },
  "/lists": { eyebrow: "Lists", title: "Token watchlists", subtitle: "Star your favorite Solana tokens. Multiple lists, sorted by market cap or change.", cta: "Open lists", accent: "blue" },
  "/id": { eyebrow: "Names", title: "Get your .sol domain", subtitle: "Register your .sol domain on Solana. Your identity on-chain. Paid in USDC.", cta: "Find a name", accent: "purple" },
  "/browser": { eyebrow: "Browser", title: "Open in your browser", subtitle: "Continue in Safari or Chrome to use your passkey wallet.", cta: "Open sol.new", accent: "blue" },

  // Gifts
  "/gift/x": { eyebrow: "X Gifts", title: "Send Solana gifts to any @X handle", subtitle: "Lock SOL, USDC, or any SPL token for an X account. Recipient signs in with X and claims in one tap — refundable after expiry.", cta: "Open X gifts", accent: "pink" },

  // Wallet / payments
  "/get": { eyebrow: "Get funds", title: "Fund your wallet", subtitle: "Receive SOL or USDC on-chain, or buy SOL or USDC with Stripe (US & EU).", cta: "Get funds", accent: "green" },
  "/ramp": { eyebrow: "Buy with Stripe", title: "Buy SOL or USDC with Stripe", subtitle: "Deeplink straight into Stripe checkout. Apple Pay or card (US & EU), sent to your sol.new wallet.", cta: "Buy with Stripe", accent: "purple" },
  "/pos": { eyebrow: "POS", title: "Point of sale", subtitle: "Charge customers with a Solana Pay QR. Tips, USDC or SOL, live confirmation.", cta: "Open POS", accent: "green" },
  "/sub": { eyebrow: "Subscriptions", title: "Credits & plans", subtitle: "Credits and on-chain USDC subscription plans for sol.new.", cta: "See plans", accent: "purple" },
  "/wallet/find": { eyebrow: "Find wallet", title: "Find your wallet", subtitle: "Match passkeys to Solana addresses when you have many wallets.", cta: "Find wallet", accent: "pink" },
  "/wallet/get": { eyebrow: "Wallet · Receive", title: "Receive crypto", subtitle: "Your address and QR code to receive SOL and tokens.", cta: "Open wallet", accent: "pink" },
  "/wallet/send": { eyebrow: "Wallet · Send", title: "Send SOL & tokens", subtitle: "Send SOL, USDC, and tokens from your passkey wallet.", cta: "Open wallet", accent: "pink" },
  "/wallet/pay": { eyebrow: "Wallet · Pay", title: "Request payment", subtitle: "Create a payment request link or QR from your wallet.", cta: "Open wallet", accent: "pink" },
  "/wallet/token": { eyebrow: "Wallet · Tokens", title: "Your tokens", subtitle: "See the tokens you created and launched from your wallet.", cta: "Open wallet", accent: "pink" },
  "/wallet/nft": { eyebrow: "Wallet · NFTs", title: "Your NFTs", subtitle: "See the NFTs in your passkey wallet.", cta: "Open wallet", accent: "pink" },
  "/wallet/multisig": { eyebrow: "Wallet · Multisig", title: "Your multisigs", subtitle: "Shared Squads wallets you are a member of.", cta: "Open wallet", accent: "pink" },
  "/wallet/settings": { eyebrow: "Wallet · Settings", title: "Wallet settings", subtitle: "Customize your wallet menu and manage this device.", cta: "Open settings", accent: "pink" },

  // Account links
  "/magic": { eyebrow: "Sign in", title: "Your sign-in link", subtitle: "Open your sol.new sign-in link to continue.", cta: "Open sol.new", accent: "purple" },
  "/unsubscribe": { eyebrow: "Email", title: "Unsubscribe", subtitle: "Manage sol.new email preferences.", cta: "Open sol.new", accent: "blue" },
  "/admin": { eyebrow: "Admin", title: "Admin", subtitle: "sol.new admin tools.", cta: "Open sol.new", accent: "purple" },
};

export function pageOgImageUrl(path: string): string | undefined {
  const key = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (!PAGE_OG_CARDS[key]) return undefined;
  return "https://sol.new/og/page?path=" + encodeURIComponent(key);
}
