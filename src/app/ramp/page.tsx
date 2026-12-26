"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PageTransition } from "@/components/page-transition";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import { MoonpayBuySellCard } from "@/components/moonpay-buy-sell";
import { friendlyError } from "@/lib/friendly-errors";
import { isValidSolanaAddress, cleanSolanaAddress } from "@/lib/solana-address";
import {
  isStripeOnrampUrl,
  parseRampParams,
  savedWalletFrom,
  shortAddress,
  RAMP_MAX_USD,
  RAMP_MIN_USD,
  type RampAsset,
} from "@/lib/ramp";

type Phase = "loading" | "redirecting" | "form" | "error";

export default function RampPage() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [wallet, setWallet] = useState("");
  const [walletSource, setWalletSource] = useState<"link" | "saved" | "typed">("typed");
  const [asset, setAsset] = useState<RampAsset>("sol");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stripeUrl, setStripeUrl] = useState<string | null>(null);
  const started = useRef(false);

  const go = useCallback(async (w: string, a: RampAsset, usd: number | null) => {
    setPhase("redirecting");
    setError(null);
    setStripeUrl(null);
    try {
      const res = await fetch("/api/stripe/onramp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet: w, asset: a, ...(usd != null ? { amountUsd: usd } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; redirectUrl?: string | null; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "Could not start Stripe checkout.");
      if (!isStripeOnrampUrl(data.redirectUrl)) {
        throw new Error("Stripe did not return a hosted checkout link. Try again from /get.");
      }
      setStripeUrl(data.redirectUrl);
      window.location.assign(data.redirectUrl);
    } catch (e) {
      setError(friendlyError(e, "Could not start Stripe checkout."));
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const p = parseRampParams(window.location.search);
    setAsset(p.asset);
    if (p.amountUsd != null) setAmount(String(p.amountUsd));

    const saved = savedWalletFrom(typeof localStorage !== "undefined" ? localStorage : null);
    const dest = p.address ?? (p.invalidAddress ? null : saved);
    if (dest) {
      setWallet(dest);
      setWalletSource(p.address ? "link" : "saved");
    }
    if (p.invalidAddress) setNotice(`"${p.invalidAddress}" is not a valid Solana address.`);
    if (p.amountError) setNotice((n) => (n ? `${n} ${p.amountError}` : p.amountError));

    // ?mode=sell opens the MoonPay off-ramp card instead of auto-redirecting to Stripe.
    const wantsSell = new URLSearchParams(window.location.search).get("mode") === "sell";
    if (dest && !p.invalidAddress && !p.amountError && !wantsSell) {
      void go(dest, p.asset, p.amountUsd);
    } else {
      setPhase("form");
    }
  }, [go]);

  // Back button from Stripe restores this page from bfcache mid-redirect.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPhase((ph) => (ph === "redirecting" ? "form" : ph));
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const w = cleanSolanaAddress(wallet.trim());
    if (!isValidSolanaAddress(w)) {
      setError("Enter a valid Solana wallet address.");
      setPhase("error");
      return;
    }
    let usd: number | null = null;
    if (amount.trim()) {
      const n = Number(amount);
      if (!Number.isFinite(n) || n < RAMP_MIN_USD || n > RAMP_MAX_USD) {
        setError(`Amount must be between $${RAMP_MIN_USD} and $${RAMP_MAX_USD.toLocaleString("en-US")} USD.`);
        setPhase("error");
        return;
      }
      usd = Math.round(n * 100) / 100;
    }
    setWallet(w);
    void go(w, asset, usd);
  };

  return (
    <PageTransition>
      <Navbar />
      <main className="mx-auto w-full max-w-md px-4 pt-8 pb-24">
        <div className="rounded-2xl border border-indigo-500/25 bg-indigo-500/5 p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-lg font-semibold text-gray-900 dark:text-white">Buy crypto with Stripe</h1>
            <span className="text-[10px] uppercase tracking-wide font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded-full">
              US &amp; EU
            </span>
          </div>

          {phase === "loading" || phase === "redirecting" ? (
            <div className="space-y-3" aria-live="polite">
              <p className="flex items-center gap-2 text-sm text-gray-700 dark:text-white/70">
                <Spinner size={16} />
                {phase === "loading" ? "Preparing Stripe checkout…" : `Opening Stripe to buy ${asset.toUpperCase()}…`}
              </p>
              {wallet && (
                <p className="text-xs text-gray-500 dark:text-white/40">
                  Destination {walletSource === "saved" ? "(your sol.new wallet)" : ""}:{" "}
                  <span className="font-mono" title={wallet}>{shortAddress(wallet)}</span>
                </p>
              )}
              {stripeUrl && (
                <a href={stripeUrl} className="block text-center text-sm font-semibold text-indigo-600 dark:text-indigo-400 underline">
                  Tap here if Stripe doesn&apos;t open
                </a>
              )}
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {notice && <p className="text-xs text-amber-600 dark:text-amber-400">{notice}</p>}
              {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}

              <label className="block space-y-1">
                <span className="text-xs text-gray-500 dark:text-white/40">Send crypto to (Solana address)</span>
                <input
                  type="text"
                  value={wallet}
                  onChange={(e) => {
                    setWallet(e.target.value);
                    setWalletSource("typed");
                  }}
                  placeholder="Your Solana wallet address"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full px-3 py-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-sm font-mono text-gray-900 dark:text-white"
                />
              </label>

              <div className="flex gap-2" role="group" aria-label="Asset to buy">
                {(["sol", "usdc"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setAsset(a)}
                    aria-pressed={asset === a}
                    className={`flex-1 text-sm font-semibold rounded-lg px-3 py-2.5 transition cursor-pointer ${
                      asset === a ? "bg-indigo-600 text-white" : "bg-black/5 dark:bg-white/5 text-gray-700 dark:text-white/60"
                    }`}
                  >
                    {a.toUpperCase()}
                  </button>
                ))}
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-gray-500 dark:text-white/40">Amount in USD (optional, $5–$10,000)</span>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400">$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={RAMP_MIN_USD}
                    max={RAMP_MAX_USD}
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="Choose on Stripe"
                    className="w-full pl-7 pr-3 py-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-sm text-gray-900 dark:text-white"
                  />
                </div>
              </label>

              {stripeUrl && phase !== "error" ? (
                <a
                  href={stripeUrl}
                  className="block w-full text-center bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl px-4 py-3.5 transition"
                >
                  Continue to Stripe
                </a>
              ) : (
                <button
                  type="submit"
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl px-4 py-3.5 transition cursor-pointer"
                >
                  Continue to Stripe — {asset.toUpperCase()}
                </button>
              )}

              <p className="text-[11px] text-gray-400 dark:text-white/30 leading-relaxed">
                Powered by Stripe. Apple Pay, card, Google Pay or bank. ID check by Stripe. US (not Hawaii) and EU
                only. No wallet yet?{" "}
                <Link href="/welcome" className="underline">Create one with a passkey</Link> or see{" "}
                <Link href="/get" className="underline">other ways to fund</Link>.
              </p>
            </form>
          )}
        </div>
        {/* MoonPay Hosted buy / sell (off-ramp to bank) */}
        <div className="mt-5">
          <MoonpayBuySellCard allowWalletInput initialWallet={wallet} />
        </div>
      </main>
    </PageTransition>
  );
}
