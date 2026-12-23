"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { formatSolUsd, useSolPrice } from "@/lib/sol-price";

type Mode = {
  name: string;
  href: string;
  tagline: string;
  sponsoredSol: number;
  sponsoredNote: string;
  ongoing: string;
  cta: string;
  accent: string;
};

const MODES: Mode[] = [
  {
    name: "Flat",
    href: "/create?type=flat",
    tagline: "Just a token. No bonding curve.",
    sponsoredSol: 0.0133,
    sponsoredNote: "On-chain rent, Metaplex metadata, network fee",
    ongoing: "None (0%)",
    cta: "Create Flat token",
    accent: "text-orange-600 dark:text-orange-400",
  },
  {
    name: "Curve",
    href: "/curve",
    tagline: "Bonding curve launch. Tradable instantly.",
    sponsoredSol: 0.0154,
    sponsoredNote: "On-chain rent, DBC pool init, network fee",
    ongoing: "10%→1% anti-sniper fee (60s), then 1% swap fee (100% to sol.new) · graduates at 42.069 SOL · 2% migration fee · 69M creator vest (7d cliff + 69d linear)",
    cta: "Launch Curve",
    accent: "text-purple-600 dark:text-purple-400",
  },
  {
    name: "Fair",
    href: "/fair",
    tagline: "69-minute fair launch. Same price for everyone.",
    sponsoredSol: 0.03,
    sponsoredNote: "Mint, 4 buckets + ATAs, atomic v1 setup & finalize, 1% creator auto-claim",
    ongoing: "5% of raised SOL · 95% + 475M tokens to locked Meteora DAMM v2 LP (~0.02 SOL), 500M to buyers, 25M (2.5%) to creator",
    cta: "Launch Fair",
    accent: "text-green-600 dark:text-green-400",
  },
];

const OTHER: { label: string; href: string; sol: number; note: string }[] = [
  { label: "NFT — Standard", href: "/nft", sol: 0.02, note: "Rent ≈ 0.015 + platform 0.005" },
  { label: "NFT — Compressed", href: "/nft", sol: 0.001, note: "Platform fee only" },
  { label: "Multisig create (Squads)", href: "/multisig", sol: 0.012, note: "Rent ≈ 0.002 + platform 0.01" },
];

function fmtSol(n: number) {
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <span className="text-xs text-gray-500 dark:text-white/50 shrink-0 pt-0.5">{label}</span>
      <span className="text-right text-sm">{children}</span>
    </div>
  );
}

export default function FeesPage() {
  const price = useSolPrice();

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full">
        <PageTransition>
          <div className="mx-auto w-full max-w-lg px-4 sm:px-6 py-6 sm:py-10 space-y-5">
            <header className="space-y-2">
              <h1 className="text-3xl font-bold tracking-tight">Fees</h1>
              <p className="text-sm text-gray-500 dark:text-white/50 leading-relaxed">
                Curve launches on sol<span className="text-purple-500 dark:text-purple-400">.new</span> are free — we pay
                the on-chain costs for you. Flat and Fair launches cost $1 (paid in SOL).
              </p>
            </header>

            <div
              className="rounded-2xl border border-purple-400/20 bg-purple-500/5 px-4 py-3 flex items-center justify-between gap-3"
              data-testid="sol-usd-rate"
            >
              <div>
                <p className="text-[11px] uppercase tracking-wider text-purple-600 dark:text-purple-400">Live SOL price</p>
                <p className="text-lg font-bold font-mono mt-0.5">
                  1 SOL ={" "}
                  {price != null
                    ? "$" + price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    : "$—"}
                </p>
              </div>
              <span className="text-[10px] text-gray-400 dark:text-white/40 text-right">
                {price != null ? "Jupiter · updates every minute" : "Price unavailable · showing SOL only"}
              </span>
            </div>

            <div className="space-y-3">
              {MODES.map((m) => (
                <section
                  key={m.name}
                  className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-4"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className={"text-lg font-bold " + m.accent}>{m.name}</h2>
                    <Link href={m.href} className="text-xs font-mono text-gray-400 dark:text-white/40 hover:text-purple-400">
                      {m.href}
                    </Link>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-white/50 mt-0.5">{m.tagline}</p>
                  <div className="mt-2 divide-y divide-black/5 dark:divide-white/5">
                    <Row label="You pay">
                      {m.name === "Fair" || m.name === "Flat" ? (
                        <>
                          <span className="font-bold text-green-600 dark:text-green-400" data-testid={m.name === "Fair" ? "fees-fair-you-pay" : "fees-flat-you-pay"}>$1</span>
                          <span className="block text-xs font-mono text-gray-500 dark:text-white/50">
                            {price != null
                              ? "~" + (1 / price).toLocaleString("en-US", { maximumFractionDigits: 5 }) + " SOL"
                              : "paid in SOL"}{" "}
                            · $1 {m.name} launch fee
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="font-bold text-green-600 dark:text-green-400">Free</span>
                          <span className="block text-xs font-mono text-gray-500 dark:text-white/50">0 SOL · $0.00</span>
                        </>
                      )}
                    </Row>
                    <Row label="Sponsored by sol.new">
                      <span className="font-mono font-semibold">~{fmtSol(m.sponsoredSol)} SOL</span>
                      <span className="font-mono text-gray-500 dark:text-white/50"> · ~{formatSolUsd(m.sponsoredSol, price)}</span>
                      <span className="block text-[11px] text-gray-400 dark:text-white/40 mt-0.5">{m.sponsoredNote}</span>
                    </Row>
                    <Row label="Ongoing fee">
                      <span className="text-xs text-gray-700 dark:text-white/70">{m.ongoing}</span>
                    </Row>
                  </div>
                  <Link
                    href={m.href}
                    className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-black text-sm font-semibold py-2.5 hover:opacity-90 transition"
                  >
                    {m.cta} <ArrowRight size={15} />
                  </Link>
                </section>
              ))}
            </div>

            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Other sol.new costs</h2>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 divide-y divide-black/5 dark:divide-white/5">
                {OTHER.map((o) => (
                  <Link key={o.label} href={o.href} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition">
                    <div>
                      <p className="text-sm font-medium">{o.label}</p>
                      <p className="text-[11px] text-gray-400 dark:text-white/40">{o.note}</p>
                    </div>
                    <div className="text-right font-mono text-xs shrink-0">
                      <p>{fmtSol(o.sol)} SOL</p>
                      <p className="text-gray-400 dark:text-white/40">{formatSolUsd(o.sol, price)}</p>
                    </div>
                  </Link>
                ))}
              </div>
              <p className="text-[11px] text-gray-400 dark:text-white/40">
                Full machine-readable list:{" "}
                <a href="/api/costs" className="text-purple-500 hover:underline">/api/costs</a>
              </p>
            </section>
          </div>
        </PageTransition>
      </main>
    </div>
  );
}
