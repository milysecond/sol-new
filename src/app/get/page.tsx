"use client";

import { useState, useCallback, useEffect } from "react";
import { PageTransition } from "@/components/page-transition";
import { Navbar } from "@/components/navbar";
import { MoneyGramRampsCard } from "@/components/moneygram-ramps";
import { StripeOnrampPanel } from "@/components/stripe-onramp";
import { MoonpayBuySellCard } from "@/components/moonpay-buy-sell";
import { QrCode } from "@/components/qr-code";
import { ConnectGate } from "@/components/connect-gate";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { Download, Copy, Check, Droplets, DollarSign } from "lucide-react";
import { AnimatedIcon } from "@/components/animated-icon";
import { friendlyError } from "@/lib/friendly-errors";
import { Spinner } from "@/components/spinner";
import { CopyableAddress } from "@/components/copyable-address";
import { copyAddress as writeAddress } from "@/lib/copy-text";

function CreditsBuySection() {
  const { publicKey } = useWallet();
  const [ok, setOk] = useState<boolean | null>(null);
  const [balance, setBalance] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const refresh = useCallback(async () => {
    if (!publicKey) {
      setOk(null);
      return;
    }
    try {
      const res = await fetch(`/api/credits/checkout?wallet=${encodeURIComponent(publicKey)}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        configured?: boolean;
        balanceCredits?: number;
      };
      setOk(data.configured === true);
      setBalance(Number(data.balanceCredits || 0));
    } catch {
      setOk(false);
    }
  }, [publicKey]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get("credits") === "success") {
        setSuccess(true);
        const sid = q.get("session_id");
        if (sid && publicKey) {
          void fetch("/api/credits/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: sid, wallet: publicKey }),
          }).then(() => refresh());
        } else {
          void refresh();
        }
      }
    } catch {
      /* ignore */
    }
  }, [refresh, publicKey]);

  const buy = async () => {
    if (!publicKey) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/credits/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet: publicKey }),
      });
      const data = (await res.json()) as { ok?: boolean; url?: string; error?: string };
      if (!res.ok || !data.ok || !data.url) {
        throw new Error(data.error || "Could not start checkout");
      }
      // Same-tab for Apple Pay on iOS Safari
      window.location.assign(data.url);
    } catch (e) {
      setError(friendlyError(e, "Checkout failed."));
      setBusy(false);
    }
  };

  if (ok === null) {
    return (
      <div className="bg-violet-500/5 border border-violet-500/20 rounded-xl p-5 text-xs text-gray-500 flex items-center gap-2">
        <Spinner size={14} /> Checking credits…
      </div>
    );
  }
  if (!ok) return null;

  return (
    <div className="bg-violet-500/5 border border-violet-500/30 rounded-xl p-5 space-y-4 ring-1 ring-violet-500/15">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
          <DollarSign size={16} className="text-violet-500" /> Credits
        </p>
        <span className="text-[10px] uppercase tracking-wide font-semibold text-violet-600 dark:text-violet-400 bg-violet-500/10 px-2 py-0.5 rounded-full">
          Live · Stripe
        </span>
      </div>
      <p className="text-xs text-gray-500 dark:text-white/45 leading-relaxed">
        <strong className="font-semibold text-gray-800 dark:text-white/80">Live:</strong> buy{" "}
        <strong className="font-semibold">A$5</strong> sol.new credits with Apple Pay or card (Stripe).
        Digital credit for fees, links, and drops — not a crypto purchase.
      </p>

      <div className="flex items-center justify-between rounded-xl bg-black/5 dark:bg-white/5 px-4 py-3">
        <span className="text-xs text-gray-500 dark:text-white/40">Your balance</span>
        <span className="text-lg font-bold tabular-nums text-gray-900 dark:text-white">
          {balance.toLocaleString()}{" "}
          <span className="text-xs font-medium text-gray-400">credits</span>
        </span>
      </div>

      {success && (
        <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 text-emerald-700 dark:text-emerald-300 text-xs">
          Payment received — credits will appear within a few seconds. Pull to refresh if needed.
        </div>
      )}

      <button
        type="button"
        onClick={() => void buy()}
        disabled={busy || !publicKey}
        className="w-full bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-semibold rounded-xl px-4 py-3.5 transition cursor-pointer flex items-center justify-center gap-2"
      >
        {busy ? <Spinner size={16} /> : null}
        Buy A$5 credits — Apple Pay
      </button>
      {error && (
        <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 text-red-400 text-xs">
          {error}
        </div>
      )}
      <p className="text-[11px] text-gray-400 dark:text-white/30">
        Stripe live Checkout · A$5.00 · 500 credits · non-refundable
      </p>
    </div>
  );
}


function StripeOnrampSection() {
  const { publicKey, refreshBalance } = useWallet();
  const [stripeOk, setStripeOk] = useState<boolean | null>(null);
  const [asset, setAsset] = useState<"sol" | "usdc">("sol");
  const [amount, setAmount] = useState(50);
  const [showCheckout, setShowCheckout] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/stripe/onramp", { cache: "no-store" })
      .then((res) => res.json() as Promise<{ configured?: boolean }>)
      .then((data) => {
        if (!cancelled) setStripeOk(data.configured === true);
      })
      .catch(() => {
        if (!cancelled) setStripeOk(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (stripeOk !== true) return null;

  const pick = (a: "sol" | "usdc") => {
    setAsset(a);
    setShowCheckout(false);
  };

  return (
    <div className="bg-indigo-500/5 border border-indigo-500/25 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
          <DollarSign size={16} className="text-indigo-500" /> Buy SOL or USDC
        </p>
        <span className="text-[10px] uppercase tracking-wide font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded-full">
          US &amp; EU · Stripe
        </span>
      </div>
      <p className="text-xs text-gray-600 dark:text-white/50 leading-relaxed">
        Buy SOL or USDC on Solana with Apple Pay or card via Stripe ($5–$10,000 USD), sent straight to
        your wallet. Available in the <strong className="font-semibold">US</strong> (SOL &amp; USDC,
        excluding Hawaii) and the <strong className="font-semibold">EU</strong> (SOL). Not available
        in Australia yet.
      </p>

      <div className="flex gap-2" role="group" aria-label="Asset to buy">
        {(["sol", "usdc"] as const).map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => pick(a)}
            aria-pressed={asset === a}
            className={`flex-1 text-sm font-semibold rounded-lg px-3 py-2.5 transition cursor-pointer ${
              asset === a
                ? "bg-indigo-600 text-white"
                : "bg-black/5 dark:bg-white/5 text-gray-700 dark:text-white/60"
            }`}
          >
            {a.toUpperCase()}
          </button>
        ))}
      </div>

      <label className="block space-y-1">
        <span className="text-xs text-gray-500 dark:text-white/40">Amount (USD)</span>
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400">$</span>
          <input
            type="number"
            inputMode="decimal"
            min={5}
            max={10000}
            step={1}
            value={amount}
            onChange={(e) => {
              setAmount(Math.max(5, Math.min(10000, parseInt(e.target.value, 10) || 5)));
              setShowCheckout(false);
            }}
            className="w-full pl-7 pr-3 py-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-sm text-gray-900 dark:text-white"
          />
        </div>
      </label>

      {!showCheckout && publicKey && (
        <button
          type="button"
          onClick={() => setShowCheckout(true)}
          className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl px-4 py-3.5 transition cursor-pointer"
        >
          Continue with Stripe — {asset.toUpperCase()}
        </button>
      )}

      {showCheckout && publicKey && (
        <StripeOnrampPanel
          key={`${asset}:${amount}`}
          wallet={publicKey}
          amountUsd={amount}
          asset={asset}
          autoOpen={false}
          onComplete={(st) => {
            if (st === "fulfillment_complete" || st === "fulfillment_processing") {
              void refreshBalance();
            }
          }}
        />
      )}
    </div>
  );
}


export default function GetPage() {
  const { publicKey, refreshBalance, handleAirdrop, airdropping, airdropDone } = useWallet();
  const { network } = useNetwork();
  const [copied, setCopied] = useState(false);

  const copyAddress = useCallback(() => {
    if (!publicKey) return;
    void writeAddress(publicKey).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [publicKey]);


  const solscanUrl = publicKey
    ? `/address/${publicKey}`
    : "#";

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full min-w-0 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-12">
        <ConnectGate action="get SOL">
          <PageTransition>
          <div className="mx-auto w-full max-w-2xl px-4 sm:px-6 py-5 sm:py-8 space-y-8">
            <div className="text-center space-y-3">
              <AnimatedIcon icon={Download} size={40} className="text-purple-400" />
              <h1 className="text-3xl font-bold tracking-tight">Get funds</h1>
              <p className="text-gray-500 dark:text-white/50">
                Receive SOL or USDC to your wallet.
              </p>
            </div>

            {/* Your address */}
            <div className="bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-5 space-y-3">
              <p className="text-xs text-gray-500 dark:text-white/40 uppercase tracking-wider">Your address</p>
              <div className="flex items-center gap-2">
                {publicKey ? (
                  <CopyableAddress
                    address={publicKey}
                    className="flex-1 text-sm text-purple-700 dark:text-purple-300"
                    onCopied={() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                  />
                ) : null}
                <button
                  onClick={copyAddress}
                  className="shrink-0 p-2 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 transition cursor-pointer"
                  title="Copy address"
                >
                  {copied ? <Check size={16} className="text-green-400" /> : <Copy size={16} className="text-gray-500 dark:text-white/50" />}
                </button>
              </div>
              {copied && <p className="text-xs text-green-400">Copied!</p>}
            </div>

            {/* QR Code */}
            <div className="bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-5 flex flex-col items-center gap-3">
              <p className="text-xs text-gray-500 dark:text-white/40 uppercase tracking-wider">Scan to send</p>
              <div className="bg-white rounded-xl p-4">
                {publicKey ? (
                  <QrCode data={`solana:${publicKey}`} size={200} className="w-[200px] h-[200px] max-sm:!w-[160px] max-sm:!h-[160px]" />
                ) : null}
              </div>
              <p className="text-xs text-gray-400 dark:text-white/30">Works with any Solana wallet</p>
            </div>

            {/* Devnet faucet */}
            {network === "devnet" && (
              <div className="bg-yellow-500/5 border border-yellow-500/20 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Droplets size={18} className="text-yellow-400" />
                  <p className="font-semibold text-yellow-300">Devnet Faucet</p>
                </div>
                <p className="text-sm text-gray-500 dark:text-white/40">Get free devnet SOL for testing.</p>
                <button
                  onClick={handleAirdrop}
                  disabled={airdropping}
                  className="w-full bg-yellow-500/20 hover:bg-yellow-500/30 border border-yellow-500/30 text-yellow-300 font-semibold rounded-xl px-4 py-3 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                >
                  {airdropping ? "Sending..." : airdropDone ? <><Check className="w-4 h-4 inline" /> 0.1 SOL sent!</> : "Airdrop 0.1 SOL"}
                </button>
              </div>
            )}

            {/* Stripe live credits — mainnet only */}
            {network === "mainnet" && <CreditsBuySection />}

            {/* Stripe Crypto Onramp (SOL / USDC, US & EU) — mainnet only */}
            {network === "mainnet" && <StripeOnrampSection />}

            {/* MoonPay Hosted buy + sell (off-ramp to bank) — mainnet only */}
            {network === "mainnet" && <MoonpayBuySellCard wallet={publicKey} />}

            {/* MoneyGram — sandbox/test only (devnet) */}
            {network === "devnet" && <MoneyGramRampsCard />}

            {/* View on explorer */}
            <a
              href={solscanUrl}
              target="_blank"
              className="flex items-center justify-center gap-1.5 w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60 rounded-xl px-4 py-3 hover:text-gray-900 dark:hover:text-white transition text-center text-sm"
            >
              View address
            </a>
          </div>
          </PageTransition>
        </ConnectGate>
      </main>
    </div>
  );
}
