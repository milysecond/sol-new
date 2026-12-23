/**
 * Single source of truth for sol.new app navigation.
 * Used by Navbar "More" tray and home icon grid.
 * No duplicate hrefs.
 */

import type { LucideIcon } from "lucide-react";
import {
  ChartCandlestick,
  Activity,
  ArrowLeftRight,
  Atom,
  BookOpen,
  AtSign,
  Award,
  Coins,
  Compass,
  CreditCard,
  Dices,
  Droplets,
  Flame,
  FolderOpen,
  Gift,
  Globe,
  History,
  HandCoins,
  Image,
  Landmark,
  Layers,
  LayoutGrid,
  LineChart,
  Link2,
  Newspaper,
  Receipt,
  Rocket,
  Scale,
  ScanLine,
  Search,
  Settings2,
  ShieldCheck,
  ShieldHalf,
  Signature,
  Smile,
  Smartphone,
  Sparkles,
  Star,
  Store,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  Waves,
  Zap,
} from "lucide-react";

export type NavCategoryId =
  | "wallet"
  | "create"
  | "payments"
  | "defi"
  | "fun"
  | "tools"
  | "info";

export type NavItem = {
  href: string;
  /** Short label for grids */
  label: string;
  /** Home tile title (can match label) */
  title: string;
  desc: string;
  icon: LucideIcon;
  color: string;
  category: NavCategoryId;
  /** Show on home rearrange grid */
  home?: boolean;
};

export const NAV_CATEGORIES: {
  id: NavCategoryId;
  title: string;
  blurb: string;
}[] = [
  { id: "wallet", title: "Wallet", blurb: "Balance, send, holdings" },
  { id: "create", title: "Create", blurb: "Mint and launch" },
  { id: "payments", title: "Payments", blurb: "Charge, request, split" },
  { id: "defi", title: "Earn & trade", blurb: "Yield, borrow, swap" },
  { id: "fun", title: "Play & social", blurb: "Gifts, drops, games" },
  { id: "tools", title: "Tools", blurb: "Links, names, utilities" },
  { id: "info", title: "Discover", blurb: "News and start here" },
];

/** Canonical list — each href appears once */
export const NAV_ITEMS: NavItem[] = [
  // Wallet
  {
    href: "/wallet",
    label: "Wallet",
    title: "Wallet",
    desc: "Get SOL, send, manage",
    icon: Wallet,
    color: "text-fuchsia-500 dark:text-fuchsia-400",
    category: "wallet",
    home: true,
  },
  {
    href: "/get",
    label: "Get funds",
    title: "Get funds",
    desc: "Deposit or buy crypto",
    icon: HandCoins,
    color: "text-emerald-600 dark:text-emerald-400",
    category: "wallet",
    home: true,
  },
  {
    href: "/portfolio",
    label: "Portfolio",
    title: "Portfolio",
    desc: "Holdings overview",
    icon: FolderOpen,
    color: "text-fuchsia-600 dark:text-fuchsia-400",
    category: "wallet",
    home: true,
  },
  {
    href: "/multisig",
    label: "Multisig",
    title: "Multisig",
    desc: "Shared wallet",
    icon: ShieldCheck,
    color: "text-blue-600 dark:text-blue-400",
    category: "create",
    home: true,
  },

  // Create
  {
    href: "/token",
    label: "Token",
    title: "Token",
    desc: "Launch your own coin",
    icon: Coins,
    color: "text-orange-500 dark:text-orange-400",
    category: "create",
    home: true,
  },
  {
    href: "/create",
    label: "Token creator",
    title: "Token creator",
    desc: "Curve launch, tradable instantly",
    icon: Sparkles,
    color: "text-orange-500 dark:text-orange-400",
    category: "create",
    home: false,
  },
  {
    href: "/curve",
    label: "Curve launch",
    title: "Curve launch",
    desc: "Tradable instantly on a bonding curve",
    icon: TrendingUp,
    color: "text-orange-500 dark:text-orange-400",
    category: "create",
    home: false,
  },
  {
    href: "/manage",
    label: "Manage token",
    title: "Manage token",
    desc: "Edit, mint more, revoke",
    icon: Settings2,
    color: "text-orange-500 dark:text-orange-400",
    category: "create",
    home: false,
  },
  {
    href: "/float",
    label: "Float",
    title: "Float",
    desc: "Launch a coin on Float",
    icon: Waves,
    color: "text-cyan-600 dark:text-cyan-400",
    category: "create",
    home: false,
  },
  {
    href: "/nft",
    label: "Mint NFT",
    title: "NFT",
    desc: "Image to NFT",
    icon: Image,
    color: "text-green-600 dark:text-green-400",
    category: "create",
    home: true,
  },
  {
    href: "/memes",
    label: "Memes",
    title: "Memes",
    desc: "Make a meme, then mint or launch it",
    icon: Smile,
    color: "text-pink-600 dark:text-pink-400",
    category: "create",
    home: true,
  },
  {
    href: "/nfts",
    label: "NFT gallery",
    title: "Browse NFTs",
    desc: "Your NFT gallery",
    icon: Layers,
    color: "text-emerald-600 dark:text-emerald-400",
    category: "create",
    home: true,
  },

  // Payments
  {
    href: "/pos",
    label: "POS",
    title: "POS",
    desc: "Charge with QR",
    icon: Store,
    color: "text-violet-600 dark:text-violet-400",
    category: "payments",
    home: true,
  },
  {
    href: "/pay",
    label: "Pay",
    title: "Pay",
    desc: "Request or scan QR",
    icon: CreditCard,
    color: "text-teal-600 dark:text-teal-400",
    category: "payments",
    home: true,
  },
  {
    href: "/card",
    label: "Card",
    title: "Virtual card",
    desc: "Apple Pay & Google Pay card",
    icon: CreditCard,
    color: "text-fuchsia-600 dark:text-fuchsia-400",
    category: "payments",
    home: false,
  },
  {
    href: "/split",
    label: "Split",
    title: "Split",
    desc: "Split a bill",
    icon: Users,
    color: "text-purple-600 dark:text-purple-400",
    category: "payments",
    home: true,
  },
  {
    href: "/ring",
    label: "Ring",
    title: "Ring",
    desc: "Private pay links",
    icon: ShieldHalf,
    color: "text-emerald-600 dark:text-emerald-400",
    category: "payments",
    home: false,
  },
  {
    href: "/receipt",
    label: "Receipt",
    title: "Receipt",
    desc: "Tx receipt",
    icon: Receipt,
    color: "text-orange-600 dark:text-orange-400",
    category: "payments",
    home: true,
  },
  {
    href: "/sub",
    label: "Subs",
    title: "Subscriptions",
    desc: "Credits & plans",
    icon: Sparkles,
    color: "text-fuchsia-600 dark:text-fuchsia-400",
    category: "payments",
    home: true,
  },

  // DeFi
  {
    href: "/swap",
    label: "Swap",
    title: "Swap",
    desc: "Trade tokens",
    icon: ArrowLeftRight,
    color: "text-fuchsia-600 dark:text-fuchsia-400",
    category: "defi",
    home: true,
  },
  {
    href: "/earn",
    label: "Earn",
    title: "Earn",
    desc: "USDC yield",
    icon: TrendingUp,
    color: "text-emerald-600 dark:text-emerald-400",
    category: "defi",
    home: true,
  },
  {
    href: "/loan",
    label: "Loan",
    title: "Loan",
    desc: "Lend & borrow",
    icon: Landmark,
    color: "text-lime-600 dark:text-lime-400",
    category: "defi",
    home: true,
  },
  {
    href: "/stake",
    label: "Stake",
    title: "Stake",
    desc: "Stake SOL",
    icon: Landmark,
    color: "text-purple-600 dark:text-purple-400",
    category: "defi",
    home: true,
  },
  {
    href: "/lst",
    label: "Liquid stake",
    title: "LST",
    desc: "Liquid stake",
    icon: Droplets,
    color: "text-cyan-600 dark:text-cyan-400",
    category: "defi",
    home: true,
  },

  // Fun
  {
    href: "/gift",
    label: "Gift",
    title: "Gift",
    desc: "Send crypto with a link",
    icon: Gift,
    color: "text-amber-500 dark:text-amber-400",
    category: "fun",
    home: true,
  },
  {
    href: "/poap",
    label: "POAP",
    title: "POAP",
    desc: "Proof of attendance",
    icon: Award,
    color: "text-violet-600 dark:text-violet-400",
    category: "fun",
    home: true,
  },
  {
    href: "/punt",
    label: "Punt",
    title: "Punt",
    desc: "Odds, picks, markets",
    icon: Trophy,
    color: "text-green-600 dark:text-green-400",
    category: "fun",
    home: true,
  },
  {
    href: "/draw",
    label: "Draw",
    title: "Draw",
    desc: "Fair raffle",
    icon: Dices,
    color: "text-violet-600 dark:text-violet-400",
    category: "fun",
    home: true,
  },

  // Tools
  {
    href: "/link",
    label: "Links",
    title: "Links",
    desc: "Short links",
    icon: Link2,
    color: "text-sky-600 dark:text-sky-400",
    category: "tools",
    home: true,
  },
  {
    href: "/id",
    label: "Names",
    title: "Names",
    desc: ".sol and more",
    icon: AtSign,
    color: "text-indigo-600 dark:text-indigo-400",
    category: "tools",
    home: true,
  },
  {
    href: "/explorer",
    label: "Explorer",
    title: "Explorer",
    desc: "Wallets, txs, tokens — in-app",
    icon: Activity,
    color: "text-rose-600 dark:text-rose-400",
    category: "tools",
    home: true,
  },
  {
    href: "/address",
    label: "Address",
    title: "Address",
    desc: "Look up any Solana address",
    icon: Activity,
    color: "text-rose-600 dark:text-rose-400",
    category: "tools",
    home: false,
  },
  {
    href: "/rent",
    label: "Rent",
    title: "Min rent",
    desc: "Min rent + gasless empty-account close",
    icon: Coins,
    color: "text-violet-600 dark:text-violet-400",
    category: "tools",
    home: true,
  },
  {
    href: "/burn",
    label: "Burn",
    title: "Burn",
    desc: "Reclaim rent",
    icon: Flame,
    color: "text-rose-600 dark:text-rose-400",
    category: "tools",
    home: true,
  },
  {
    href: "/lists",
    label: "Lists",
    title: "Lists",
    desc: "Watchlists",
    icon: Star,
    color: "text-amber-600 dark:text-amber-400",
    category: "tools",
    home: true,
  },

  // Info
  {
    href: "/starter",
    label: "Starter",
    title: "Starter",
    desc: "New to Solana? Start here",
    icon: Zap,
    color: "text-purple-600 dark:text-purple-400",
    category: "info",
    home: true,
  },
  {
    href: "/news",
    label: "News",
    title: "News",
    desc: "Solana news",
    icon: Newspaper,
    color: "text-slate-600 dark:text-slate-300",
    category: "info",
    home: true,
  },
  {
    href: "/whats-new",
    label: "What's new",
    title: "What's new",
    desc: "Product updates",
    icon: Sparkles,
    color: "text-orange-500 dark:text-orange-400",
    category: "info",
    home: true,
  },
  {
    href: "/traction",
    label: "Traction",
    title: "Traction",
    desc: "Daily signups (UTC)",
    icon: TrendingUp,
    color: "text-emerald-500 dark:text-emerald-400",
    category: "info",
    home: true,
  },
  {
    href: "/home",
    label: "Home",
    title: "Home",
    desc: "App home",
    icon: Zap,
    color: "text-purple-500 dark:text-purple-400",
    category: "info",
    home: false,
  },  {
    href: "/wallet/find",
    label: "Find wallet",
    title: "Find wallet",
    desc: "Look up a wallet address",
    icon: Search,
    color: "text-fuchsia-500 dark:text-fuchsia-400",
    category: "wallet",
    home: false,
  },
  {
    href: "/launch",
    label: "Live launches",
    title: "Live launches",
    desc: "pump.fun tokens launching now",
    icon: Rocket,
    color: "text-orange-500 dark:text-orange-400",
    category: "create",
    home: false,
  },
  {
    href: "/pool",
    label: "Create pool",
    title: "Create pool",
    desc: "Meteora liquidity pool",
    icon: Droplets,
    color: "text-blue-500 dark:text-blue-400",
    category: "create",
    home: false,
  },
  {
    href: "/gallery",
    label: "Gallery",
    title: "Token gallery",
    desc: "Orbit launched tokens",
    icon: Globe,
    color: "text-purple-500 dark:text-purple-400",
    category: "create",
    home: false,
  },
  {
    href: "/claim-fees",
    label: "Claim fees",
    title: "Claim fees",
    desc: "Claim your curve fees",
    icon: HandCoins,
    color: "text-orange-500 dark:text-orange-400",
    category: "create",
    home: false,
  },
  {
    href: "/trade",
    label: "Trade",
    title: "Trade",
    desc: "Charts, buy & sell with USDC",
    icon: ChartCandlestick,
    color: "text-violet-500 dark:text-violet-400",
    category: "defi",
    home: false,
  },
  {
    href: "/stocks",
    label: "Stocks",
    title: "Stocks",
    desc: "Tokenized stocks on Solana",
    icon: LineChart,
    color: "text-emerald-500 dark:text-emerald-400",
    category: "defi",
    home: false,
  },
  {
    href: "/strangers",
    label: "Strangers",
    title: "Strangers",
    desc: "Talk to a random stranger",
    icon: Users,
    color: "text-pink-500 dark:text-pink-400",
    category: "fun",
    home: false,
  },
  {
    href: "/pods",
    label: "Podcasts",
    title: "Podcasts",
    desc: "Solana and crypto podcasts",
    icon: Newspaper,
    color: "text-violet-500 dark:text-violet-400",
    category: "fun",
    home: false,
  },
  {
    href: "/scan",
    label: "Scan",
    title: "Scan address",
    desc: "Scan any Solana address",
    icon: ScanLine,
    color: "text-cyan-500 dark:text-cyan-400",
    category: "tools",
    home: false,
  },
  {
    href: "/message",
    label: "Sign message",
    title: "Sign a message",
    desc: "Prove you own a wallet",
    icon: Signature,
    color: "text-indigo-500 dark:text-indigo-400",
    category: "tools",
    home: false,
  },
  {
    href: "/dir",
    label: "Directory",
    title: "Directory",
    desc: "Every page on one page",
    icon: LayoutGrid,
    color: "text-gray-500 dark:text-gray-400",
    category: "info",
    home: false,
  },
  {
    href: "/features",
    label: "Features",
    title: "Features",
    desc: "Features at a glance",
    icon: Sparkles,
    color: "text-purple-500 dark:text-purple-400",
    category: "info",
    home: false,
  },
  {
    href: "/docs",
    label: "Docs",
    title: "Docs & costs",
    desc: "Guides and fees",
    icon: BookOpen,
    color: "text-blue-500 dark:text-blue-400",
    category: "info",
    home: false,
  },
  {
    href: "/amm-demo",
    label: "Pool demo",
    title: "How a pool works",
    desc: "Liquidity pool pricing demo",
    icon: Droplets,
    color: "text-purple-500 dark:text-purple-400",
    category: "info",
    home: false,
  },
  {
    href: "/quantum",
    label: "Quantum",
    title: "Passkeys & quantum",
    desc: "Are passkeys quantum resistant?",
    icon: Atom,
    color: "text-violet-500 dark:text-violet-400",
    category: "info",
    home: false,
  },
  {
    href: "/compare",
    label: "Compare",
    title: "Compare",
    desc: "sol.new vs launchpads",
    icon: Scale,
    color: "text-amber-500 dark:text-amber-400",
    category: "info",
    home: false,
  },
  {
    href: "/changelog",
    label: "Changelog",
    title: "Changelog",
    desc: "Release history",
    icon: History,
    color: "text-gray-500 dark:text-gray-400",
    category: "info",
    home: false,
  },
  {
    href: "/onboard",
    label: "Get started",
    title: "Get started",
    desc: "New here? Start here",
    icon: Compass,
    color: "text-purple-500 dark:text-purple-400",
    category: "info",
    home: false,
  },
  {
    href: "/clip",
    label: "iPhone clip",
    title: "iPhone App Clip",
    desc: "sol.new on iPhone, no install",
    icon: Smartphone,
    color: "text-gray-500 dark:text-gray-400",
    category: "info",
    home: false,
  },
  {
    href: "/privacy",
    label: "Privacy",
    title: "Privacy",
    desc: "Privacy policy",
    icon: ShieldCheck,
    color: "text-gray-500 dark:text-gray-400",
    category: "info",
    home: false,
  },
  {
    href: "/terms",
    label: "Terms",
    title: "Terms",
    desc: "Terms of use",
    icon: BookOpen,
    color: "text-gray-500 dark:text-gray-400",
    category: "info",
    home: false,
  },
];

export const NAV_BY_HREF = new Map(NAV_ITEMS.map((i) => [i.href, i]));

export function homeNavItems(): NavItem[] {
  return NAV_ITEMS.filter((i) => i.home !== false && i.href !== "/home");
}

/** Default home order (product priority, not A–Z) */
export const HOME_DEFAULT_ORDER: string[] = [
  "/wallet",
  "/get",
  "/pos",
  "/gift",
  "/token",
  "/swap",
  "/pay",
  "/sub",
  "/portfolio",
  "/nft",
  "/memes",
  "/poap",
  "/earn",
  "/loan",
  "/stake",
  "/lst",
  "/split",
  "/punt",
  "/draw",
  "/receipt",
  "/link",
  "/id",
  "/explorer",
  "/address",
  "/burn",
  "/multisig",
  "/nfts",
  "/lists",
  "/starter",
  "/news",
  "/whats-new",
  "/traction",
];

export function sortNavAlpha(items: NavItem[]): NavItem[] {
  return [...items].sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { sensitivity: "base" }),
  );
}

export function groupNavByCategory(items: NavItem[]): {
  id: NavCategoryId;
  title: string;
  items: NavItem[];
}[] {
  const byCat = new Map<NavCategoryId, NavItem[]>();
  for (const c of NAV_CATEGORIES) byCat.set(c.id, []);
  for (const item of items) {
    const list = byCat.get(item.category);
    if (list) list.push(item);
  }
  return NAV_CATEGORIES.map((c) => ({
    id: c.id,
    title: c.title,
    items: byCat.get(c.id) || [],
  })).filter((g) => g.items.length > 0);
}

const MENU_ORDER_KEY = "sol.new.menu.order";

export function getMenuCustomOrder(): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(MENU_ORDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
}

export function setMenuCustomOrder(order: string[]) {
  try {
    localStorage.setItem(MENU_ORDER_KEY, JSON.stringify(order));
    window.dispatchEvent(new CustomEvent("sol.new.menuOrder", { detail: { order } }));
  } catch {
    /* ignore */
  }
}

export function clearMenuCustomOrder() {
  try {
    localStorage.removeItem(MENU_ORDER_KEY);
    window.dispatchEvent(new CustomEvent("sol.new.menuOrder", { detail: { reset: true } }));
  } catch {
    /* ignore */
  }
}

export function applyOrder(items: NavItem[], order: string[] | null): NavItem[] {
  if (!order?.length) return items;
  const map = new Map(items.map((i) => [i.href, i]));
  const out: NavItem[] = [];
  for (const h of order) {
    const it = map.get(h);
    if (it) {
      out.push(it);
      map.delete(h);
    }
  }
  for (const it of items) {
    if (map.has(it.href)) out.push(it);
  }
  return out;
}

export function filterNav(items: NavItem[], q: string): NavItem[] {
  const s = q.trim().toLowerCase();
  if (!s) return items;
  return items.filter(
    (i) =>
      i.label.toLowerCase().includes(s) ||
      i.title.toLowerCase().includes(s) ||
      i.desc.toLowerCase().includes(s) ||
      i.href.toLowerCase().includes(s) ||
      i.category.includes(s),
  );
}

/* ------------------------------------------------------------------ */
/* X-style sidebar: a short, sorted primary list + everything else in  */
/* "More", so no tool is lost.                                         */
/* ------------------------------------------------------------------ */

export type SidebarEntry = {
  href: string;
  label: string;
  icon: LucideIcon;
};

/** Top-level sidebar items, ordered by core journey / revenue priority. */
export const SIDEBAR_PRIMARY: { href: string; label: string }[] = [
  { href: "/home", label: "Home" },
  { href: "/trade", label: "Trade" },
  { href: "/swap", label: "Swap" },
  { href: "/card", label: "Card" },
  { href: "/token", label: "Launch" },
  { href: "/wallet", label: "Wallet" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/pay", label: "Pay" },
];

const byHref = () => new Map(NAV_ITEMS.map((i) => [i.href, i]));

export function sidebarPrimaryItems(): SidebarEntry[] {
  const map = byHref();
  return SIDEBAR_PRIMARY.flatMap(({ href, label }) => {
    const it = map.get(href);
    return it ? [{ href, label, icon: it.icon }] : [];
  });
}

/** Grouped order for the "More" menu (remaining tools). */
const MORE_GROUPS: { title: string; hrefs: string[] }[] = [
  {
    title: "Wallet",
    hrefs: ["/get", "/wallet/find", "/multisig", "/scan", "/message"],
  },
  {
    title: "Launch & tokens",
    hrefs: [
      "/launch",
      "/curve",
      "/create",
      "/manage",
      "/claim-fees",
      "/float",
      "/pool",
      "/stocks",
    ],
  },
  {
    title: "NFTs",
    hrefs: ["/nft", "/memes", "/nfts", "/gallery"],
  },
  {
    title: "Payments",
    hrefs: ["/pos", "/split", "/ring", "/receipt", "/sub"],
  },
  {
    title: "Earn",
    hrefs: ["/earn", "/stake", "/lst", "/loan"],
  },
  {
    title: "Play & social",
    hrefs: ["/gift", "/punt", "/draw", "/poap", "/strangers", "/pods"],
  },
  {
    title: "Tools",
    hrefs: [
      "/link",
      "/id",
      "/explorer",
      "/address",
      "/rent",
      "/burn",
      "/lists",
      "/dir",
    ],
  },
  {
    title: "Discover",
    hrefs: [
      "/starter",
      "/onboard",
      "/news",
      "/whats-new",
      "/changelog",
      "/features",
      "/docs",
      "/traction",
      "/compare",
      "/quantum",
      "/amm-demo",
      "/clip",
    ],
  },
  { title: "Legal", hrefs: ["/privacy", "/terms"] },
];

/**
 * Every catalog item not in the primary list, grouped. Items missing from
 * MORE_GROUPS land in an "Other" group, so newly added tools are never lost.
 */
export function sidebarMoreGroups(): { title: string; items: SidebarEntry[] }[] {
  const primary = new Set(SIDEBAR_PRIMARY.map((p) => p.href));
  const map = byHref();
  const seen = new Set<string>();
  const groups = MORE_GROUPS.map((g) => ({
    title: g.title,
    items: g.hrefs.flatMap((href) => {
      const it = map.get(href);
      if (!it || primary.has(href) || seen.has(href)) return [];
      seen.add(href);
      return [{ href, label: it.label, icon: it.icon }];
    }),
  }));
  const other = NAV_ITEMS.filter(
    (i) => !primary.has(i.href) && !seen.has(i.href),
  ).map((i) => ({ href: i.href, label: i.label, icon: i.icon }));
  if (other.length) groups.push({ title: "Other", items: other });
  return groups.filter((g) => g.items.length > 0);
}
