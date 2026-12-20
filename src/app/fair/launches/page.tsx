"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ArrowUpRight, Clock, Rocket, ShieldCheck, Users } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import { PageTransition } from "@/components/page-transition";
import { useNetwork } from "@/lib/network";
import { useSolPrice } from "@/lib/sol-price";
import {
  fairClearingPrice,
  formatPriceExact,
  formatPriceHuman,
  formatUsdPrice,
  formatUsdTotal,
  quoteToUsd,
} from "@/lib/fair-price";
import { fairTradeLink } from "@/lib/fair-trade-link";

type Status = "upcoming" | "live" | "ended" | "graduated" | "unknown";
type Filter = "all" | "live" | "ended";

interface Launch {
  mint: string;
  network: "mainnet" | "devnet";
  creatorWallet: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  startTime: number | null;
  endTime: number | null;
  createdAt: number;
  status: Status;
  solRaised: number | null;
  depositCount: number | null;
  quoteSymbol?: "SOL" | "USDC";
  quoteRaised?: number | null;
  quoteDecimals?: number;
  raisedLamports?: string | null;
  poolAllocationRaw?: string | null;
}

const STATUS_BADGE: Record<Status, { label: string; color: string }> = {
  upcoming: { label: "Upcoming", color: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-400/30" },
  live: { label: "Live", color: "bg-green-500/15 text-green-600 dark:text-green-400 border-green-500/30" },
  ended: { label: "Ended", color: "bg-black/5 dark:bg-white/10 text-gray-600 dark:text-white/60 border-black/10 dark:border-white/10" },
  graduated: { label: "Graduated", color: "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-400/30" },
  unknown: { label: "Unknown", color: "bg-black/5 dark:bg-white/10 text-gray-500 dark:text-white/50 border-black/10 dark:border-white/10" },
};

function short(addr: string) {
  return addr.length > 10 ? addr.slice(0, 4) + "…" + addr.slice(-4) : addr;
}

/** Countdown shown in minutes (e.g. "54m 12s"), even past an hour. */
function fmtMinutes(secs: number) {
  if (secs <= 0) return "0m 00s";
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m + "m " + String(s).padStart(2, "0") + "s";
}

function fmtSol(n: number | null) {
  if (n == null) return "—";
  if (n === 0) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 4 : 2 });
}

function isLive(l: Launch, now: number) {
  if (l.endTime) return now < l.endTime;
  return l.status === "live" || l.status === "upcoming";
}

function TokenImage({ src, symbol }: { src: string | null; symbol: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return (
      <div className="w-14 h-14 rounded-2xl bg-green-500/10 border border-green-500/20 flex items-center justify-center shrink-0 text-green-600 dark:text-green-400 font-bold text-sm">
        {(symbol || "?").slice(0, 4)}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={symbol + " logo"}
      loading="lazy"
      onError={() => setBroken(true)}
      className="w-14 h-14 rounded-2xl object-cover border border-black/10 dark:border-white/10 shrink-0 bg-black/[0.02] dark:bg-white/[0.03]"
    />
  );
}

export default function FairLaunchesPage() {
  const { network, toggle } = useNetwork();
  const price = useSolPrice();
  const [launches, setLaunches] = useState<Launch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/fair/launches?network=" + network, { cache: "no-store" });
      const j = (await res.json()) as { ok?: boolean; launches?: Launch[]; error?: string };
      if (!res.ok || !j.ok) throw new Error(j.error || "Could not load Fair launches.");
      setLaunches(j.launches ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load Fair launches.");
      setLaunches((prev) => prev ?? []);
    }
  }, [network]);

  useEffect(() => {
    setLaunches(null);
    void load();
    const poll = setInterval(() => void load(), 20_000);
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  const shown = useMemo(() => {
    const list = launches ?? [];
    if (filter === "live") return list.filter((l) => isLive(l, now));
    if (filter === "ended") return list.filter((l) => !isLive(l, now));
    return list;
  }, [launches, filter, now]);

  const liveCount = (launches ?? []).filter((l) => isLive(l, now)).length;

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col pb-20 sm:pb-0">
      <Navbar />
      <main className="flex-1 w-full pb-24">
        <PageTransition>
          <div className="mx-auto w-full max-w-2xl px-4 sm:px-6 py-5 sm:py-8 space-y-5">
            <div className="flex items-center justify-between">
              <Link
                href="/fair"
                className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-white/50 hover:text-gray-900 dark:hover:text-white transition"
              >
                <ArrowLeft size={16} /> Launch Fair
              </Link>
              <button
                type="button"
                onClick={toggle}
                className={
                  "text-[11px] font-mono uppercase px-2.5 py-1 rounded-full border transition cursor-pointer " +
                  (network === "devnet"
                    ? "border-amber-400/40 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    : "border-green-500/30 bg-green-500/10 text-green-600 dark:text-green-400")
                }
                title="Click to switch Solana network"
              >
                {network}
              </button>
            </div>

            <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-600 dark:text-green-400 bg-green-500/10 border border-green-500/20 rounded-full px-2.5 py-0.5">
                  <ShieldCheck size={13} /> Fair launches · Same price for everyone
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Fair Launches</h1>
                <p className="text-sm text-gray-500 dark:text-white/50">
                  {launches ? liveCount + " live now · " : ""}
                  SOL{" "}
                  <span className="font-mono" data-testid="fair-launches-sol-price">
                    {price != null
                      ? "$" + price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                      : "$—"}
                  </span>
                </p>
              </div>
              <Link
                href="/fair"
                className="inline-flex items-center justify-center gap-1.5 bg-green-600 hover:bg-green-500 text-white font-semibold text-sm rounded-xl py-3 px-4 transition shrink-0"
              >
                <Rocket size={16} /> Launch Fair — Free
              </Link>
            </header>

            <div className="flex items-center gap-2" role="tablist" aria-label="Filter launches">
              {(["all", "live", "ended"] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                  className={
                    "text-xs font-semibold px-3.5 py-1.5 rounded-full border transition cursor-pointer capitalize " +
                    (filter === f
                      ? "bg-gray-900 dark:bg-white text-white dark:text-black border-transparent"
                      : "border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60 hover:border-green-500/50")
                  }
                >
                  {f}
                </button>
              ))}
            </div>

            {error && (
              <p className="text-xs text-red-500 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2">{error}</p>
            )}

            {launches === null ? (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            ) : shown.length === 0 ? (
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-8 text-center space-y-3">
                <p className="text-sm text-gray-500 dark:text-white/50">
                  {filter === "live" ? "No live Fair launches right now." : filter === "ended" ? "No ended Fair launches yet." : "No Fair launches yet."}
                </p>
                <Link href="/fair" className="inline-flex items-center gap-1 text-sm font-semibold text-green-600 dark:text-green-400">
                  Be the first to launch <ArrowRight size={14} />
                </Link>
              </div>
            ) : (
              <ul className="space-y-3">
                {shown.map((l) => {
                  const live = isLive(l, now);
                  const status: Status = live ? (l.startTime && now < l.startTime ? "upcoming" : "live") : l.status === "graduated" ? "graduated" : "ended";
                  const badge = STATUS_BADGE[status];
                  const remaining = live && l.endTime ? Math.max(0, l.endTime - now) : 0;
                  const vanity = l.mint.startsWith("FA1R");
                  return (
                    <li key={l.mint}>
                      <div
                        className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] hover:border-green-500/50 transition"
                        data-testid="fair-launch-card"
                      >
                      <Link
                        href={"/fair/" + l.mint + (network === "devnet" ? "?network=devnet" : "")}
                        className="block p-4"
                      >
                        <div className="flex items-start gap-3">
                          <TokenImage src={l.imageUrl} symbol={l.symbol} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-bold truncate">
                                {l.name || "Unnamed"}{" "}
                                <span className="font-mono text-xs text-gray-500 dark:text-white/50">${l.symbol}</span>{" "}
                                <span
                                  data-testid="fair-launch-quote"
                                  className={
                                    "font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded-md border align-middle " +
                                    (l.quoteSymbol === "USDC"
                                      ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
                                      : "bg-black/5 dark:bg-white/10 text-gray-600 dark:text-white/60 border-black/10 dark:border-white/10")
                                  }
                                >
                                  {l.quoteSymbol === "USDC" ? "USDC" : "SOL"}
                                </span>
                              </p>
                              <span className={"text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full border shrink-0 " + badge.color}>
                                {badge.label}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-1 text-[11px] font-mono text-gray-500 dark:text-white/50">
                              <span
                                className={
                                  vanity
                                    ? "px-1.5 py-0.5 rounded-md bg-green-500/10 text-green-600 dark:text-green-400 border border-green-500/20"
                                    : ""
                                }
                              >
                                {l.mint.slice(0, 4)}…{l.mint.slice(-4)}
                              </span>
                              <span>· by {short(l.creatorWallet)}</span>
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2 mt-3">
                          <div className="rounded-xl border border-black/5 dark:border-white/5 px-2.5 py-2">
                            <p className="text-[10px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                              <Clock size={11} /> {live ? "Ends in" : "Window"}
                            </p>
                            <p className={"text-sm font-bold font-mono mt-0.5 " + (live ? "text-green-600 dark:text-green-400" : "")}>
                              {live ? fmtMinutes(remaining) : l.startTime && l.endTime ? Math.round((l.endTime - l.startTime) / 60) + "m" : "—"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-black/5 dark:border-white/5 px-2.5 py-2">
                            <p className="text-[10px] text-gray-500 dark:text-white/40">Raised</p>
                            <p className="text-sm font-bold font-mono mt-0.5">{fmtSol(l.quoteRaised ?? l.solRaised)} {l.quoteSymbol === "USDC" ? "USDC" : "SOL"}</p>
                            <p className="text-[10px] font-mono text-gray-400 dark:text-white/40">
                              {(l.quoteRaised ?? l.solRaised) == null
                                ? "—"
                                : l.quoteSymbol === "USDC"
                                  ? (l.quoteRaised ?? l.solRaised ?? 0) === 0
                                    ? "$0.00"
                                    : "≈ " + formatUsdTotal(l.quoteRaised ?? l.solRaised ?? 0)
                                  : formatUsdTotal(quoteToUsd(l.solRaised ?? 0, "SOL", price))}

                            </p>
                          </div>
                          <div className="rounded-xl border border-black/5 dark:border-white/5 px-2.5 py-2">
                            <p className="text-[10px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                              <Users size={11} /> Deposits
                            </p>
                            <p className="text-sm font-bold font-mono mt-0.5">{l.depositCount ?? "—"}</p>
                          </div>
                          {(() => {
                            const qs = l.quoteSymbol === "USDC" ? "USDC" : "SOL";
                            const c = fairClearingPrice({
                              raisedRaw: l.raisedLamports ?? null,
                              poolAllocationRaw: l.poolAllocationRaw ?? "840000000000000000",
                              quoteDecimals: l.quoteDecimals ?? (qs === "USDC" ? 6 : 9),
                            });
                            const usd = quoteToUsd(c.price, qs, price);
                            return (
                              <div className="col-span-3 rounded-xl border border-black/5 dark:border-white/5 px-2.5 py-2 flex items-center justify-between gap-2">
                                <p className="text-[10px] text-gray-500 dark:text-white/40">Clearing price / token</p>
                                {c.hasPrice ? (
                                  <p
                                    className="text-xs font-bold font-mono text-right break-all"
                                    data-testid="fair-launch-clearing-price"
                                    title={formatPriceExact(c.price) + " " + qs + " per token"}
                                  >
                                    {formatPriceHuman(c.price)} {qs}
                                    <span className="font-normal text-gray-400 dark:text-white/40">{" ≈ " + formatUsdPrice(usd)}</span>
                                  </p>
                                ) : (
                                  <p className="text-xs font-mono text-gray-400 dark:text-white/40">No deposits yet</p>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      </Link>
                      {status === "graduated" && (() => {
                        const t = fairTradeLink({ mint: l.mint, quoteSymbol: l.quoteSymbol, network: l.network, graduated: true });
                        return (
                          <div className="flex justify-end px-4 pb-3 -mt-1">
                            <a
                              href={t.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid="fair-launch-trade"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full border border-green-500/40 bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-500/20 transition"
                            >
                              Trade <ArrowUpRight size={12} />
                            </a>
                          </div>
                        );
                      })()}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </PageTransition>
      </main>
    </div>
  );
}
