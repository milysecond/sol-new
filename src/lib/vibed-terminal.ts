/**
 * Vibed Terminal API client (white-label trading terminal).
 * Docs: https://vibed.cards/llms.txt ("Terminal API"), https://vibed.cards/openapi.json
 *
 * The pk_term_ key is a publishable key: the docs say it is safe in a browser
 * and CORS is open, so the browser calls Vibed directly. No secret key here.
 * Kept separate from the Vibed Cards server code in vibed.ts / vibed-server.ts.
 */

export const TERMINAL_BASE = "https://vibed.cards/api/v1/terminal";
export const TERMINAL_KEY = process.env.NEXT_PUBLIC_VIBED_TERMINAL_KEY || "pk_term_c7b8fde9702507933c1f30a671f5748b";
export const TERMINAL_FALLBACK_ACCENT = "#a855f7";
export const USDC_DECIMALS = 6;
export const BUY_MIN_USD = 1;
export const BUY_MAX_USD = 10000;
export const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1D"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export type TerminalConfig = {
  name: string;
  logo_url: string | null;
  accent_color: string | null;
  fee_percent: number;
  show_powered_by: boolean;
  hosted_url?: string;
};

export type TerminalToken = {
  mint: string;
  symbol: string;
  name?: string;
  logo?: string | null;
  decimals?: number;
  price?: number | null;
  change24h?: number | null;
  mcap?: number | null;
  fdv?: number | null;
  liquidity?: number | null;
  volume24h?: number | null;
  holders?: number | null;
  supply?: number | null;
  createdAt?: string | null;
  listedAt?: string | null;
  trendingRank?: number | null;
  stock?: boolean;
  maxBuyUsd?: number | null;
  mintRevoked?: boolean;
  freezeRevoked?: boolean;
  verifiedByJupiter?: boolean;
};

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type TerminalTrade = { id: string; side: "buy" | "sell"; usd: number; amount: number; price: number; wallet: string; tx: string; at: string };
export type Holder = { wallet: string; amount: number; pct: number; pool?: boolean; label?: string | null };
export type Quote = { amountIn: string; amountOut: string; minAmountOut?: string; feeOut?: string; partnerFee?: string; route?: string[] };
export type TradeBody = { wallet: string; mint: string; side: "buy" | "sell"; usd?: number; amount?: string };

export class TerminalError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

async function call<T>(path: string, init?: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(TERMINAL_BASE + path, {
      method: init?.method ?? "GET",
      headers: {
        "x-vibed-key": TERMINAL_KEY,
        ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init?.signal,
      cache: "no-store",
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new TerminalError("Can't reach the market right now. Check your connection and try again.", 0, "NETWORK");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok || !data) {
    const msg =
      data?.error?.message ||
      (res.status === 429 ? "Too many requests. Wait a minute and try again." : "Something went wrong. Please try again.");
    throw new TerminalError(msg, res.status, data?.error?.code ?? null);
  }
  return data;
}

export const terminal = {
  config: (signal?: AbortSignal) => call<TerminalConfig>("/config", { signal }),
  tokens: (signal?: AbortSignal) => call<{ tokens: TerminalToken[] }>("/tokens", { signal }).then((r) => r.tokens ?? []),
  search: (q: string, signal?: AbortSignal) =>
    call<{ tokens: TerminalToken[] }>("/search?q=" + encodeURIComponent(q), { signal }).then((r) => r.tokens ?? []),
  token: (mint: string, signal?: AbortSignal) => call<TerminalToken>("/tokens/" + encodeURIComponent(mint), { signal }),
  candles: (mint: string, tf: Timeframe, signal?: AbortSignal) =>
    call<{ candles: Candle[] }>("/tokens/" + encodeURIComponent(mint) + "/candles?tf=" + tf, { signal }).then((r) => r.candles ?? []),
  trades: (mint: string, signal?: AbortSignal) =>
    call<{ trades: TerminalTrade[] }>("/tokens/" + encodeURIComponent(mint) + "/trades", { signal }).then((r) => r.trades ?? []),
  holders: (mint: string, signal?: AbortSignal) =>
    call<{ holders: Holder[] }>("/tokens/" + encodeURIComponent(mint) + "/holders", { signal }).then((r) => r.holders ?? []),
  quote: (body: TradeBody, signal?: AbortSignal) => call<{ quote: Quote }>("/quote", { method: "POST", body, signal }).then((r) => r.quote),
  build: (body: TradeBody) => call<{ transaction: string; fingerprint: string; quote?: Quote }>("/build", { method: "POST", body }),
  submit: (body: { wallet: string; mint: string; signed_transaction: string; fingerprint: string }) =>
    call<{ signature: string; recorded?: boolean }>("/submit", { method: "POST", body }),
};

/** Tabs: Trending by trendingRank, New by listedAt (newest first), Stocks by volume. */
export type ListTab = "trending" | "new" | "stocks";
export function tokensForTab(all: TerminalToken[], tab: ListTab): TerminalToken[] {
  if (tab === "trending")
    return all.filter((t) => t.trendingRank != null).sort((a, b) => (a.trendingRank ?? 0) - (b.trendingRank ?? 0));
  if (tab === "stocks") return all.filter((t) => t.stock).sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));
  return all
    .filter((t) => !t.stock && (t.listedAt || t.createdAt))
    .sort((a, b) => String(b.listedAt || b.createdAt).localeCompare(String(a.listedAt || a.createdAt)));
}

/** Accent from /config, only if it is a plain hex colour. */
export function safeAccent(c: string | null | undefined): string {
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : TERMINAL_FALLBACK_ACCENT;
}

/** "1.5" with 5 decimals -> "150000". Returns null for invalid input or too many decimals. */
export function toBaseUnits(input: string, decimals: number): string | null {
  const s = input.trim().replace(/,/g, "");
  if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return null;
  const [whole = "", frac = ""] = s.split(".");
  if (frac.length > decimals) return null;
  const raw = (whole + frac.padEnd(decimals, "0")).replace(/^0+/, "");
  return raw === "" ? "0" : raw;
}

/** "150000" with 5 decimals -> 1.5 (number, display only). */
export function fromBaseUnits(raw: string | undefined | null, decimals: number): number {
  if (!raw || !/^\d+$/.test(raw)) return 0;
  const s = raw.padStart(decimals + 1, "0");
  return Number(s.slice(0, s.length - decimals) + "." + s.slice(s.length - decimals));
}

export function fmtUsd(n: number | null | undefined, compact = false): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (compact && Math.abs(n) >= 1000)
    return "$" + Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
  return "$" + fmtNum(n);
}

/** Price-friendly number: small prices keep significant digits. */
export function fmtNum(n: number | null | undefined, compact = false): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (compact && a >= 1000) return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
  if (a === 0) return "0";
  if (a >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: a >= 1000 ? 0 : 2 });
  if (a >= 0.01) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return n.toLocaleString("en-US", { maximumSignificantDigits: 4 });
}

export function fmtPct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return (n > 0 ? "+" : "") + n.toFixed(2) + "%";
}

export function shortAddr(a: string): string {
  return a.length > 10 ? a.slice(0, 4) + "…" + a.slice(-4) : a;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
}

export function isMintLike(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
