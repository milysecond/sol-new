"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useWallet } from "@/lib/wallet-context";
import { Spinner } from "@/components/spinner";
import { Navbar } from "@/components/navbar";
import { HomeIconGrid } from "@/components/home-icon-grid";
import { FaucetFooter } from "@/components/faucet-footer";
import { CreateCta } from "@/components/create-cta";
import { MarketingSplash } from "@/components/marketing-splash";
import { btnSecondary, btnUtility } from "@/lib/ui-buttons";

export default function HomePage() {
  const { publicKey, connect, loading } = useWallet();
  const [ready, setReady] = useState(false);
  const [onboarded, setOnboarded] = useState(false);

  useEffect(() => {
    try {
      setOnboarded(
        localStorage.getItem("sol.new.onboard.done") === "1" ||
          Boolean(localStorage.getItem("sol.new.wallet")),
      );
    } catch {
      /* ignore */
    }
    setReady(true);
  }, [publicKey]);

  // Signed-in / already onboarded → app home (not marketing landing)
  if (ready && (publicKey || onboarded)) {
    return (
      <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6 pb-28">
          <header className="space-y-1">
            <p className="text-[11px] uppercase tracking-wider text-violet-500 font-semibold">
              sol.new
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {publicKey ? "Your apps" : "Welcome back"}
            </h1>
            <p className="text-sm text-gray-500 dark:text-white/45">
              {publicKey
                ? `Wallet ${publicKey.slice(0, 4)}…${publicKey.slice(-4)} · pick a tool`
                : "Connect your passkey wallet, then jump into any app."}
            </p>
          </header>
          <CreateCta variant="app" />
          {!publicKey && (
            <button
              type="button"
              onClick={() => void connect()}
              disabled={loading}
              className={`${btnSecondary} w-full sm:w-auto`}
            >
              {loading ? "Connecting…" : "Connect wallet"}
            </button>
          )}
          <HomeIconGrid />
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2.5">
            <Link href="/wallet/get" className={`${btnSecondary} w-full sm:w-auto`}>
              Open wallet →
            </Link>
            <Link href="/get" className={`${btnUtility} w-full sm:w-auto`}>
              Get funds
            </Link>
            <Link href="/whats-new" className={`${btnUtility} w-full sm:w-auto`}>
              What&apos;s new
            </Link>
          </div>
        </main>
        <FaucetFooter />
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="min-h-dvh bg-[#08070d] text-white flex items-center justify-center">
        <Spinner size={28} />
      </div>
    );
  }

  return <MarketingSplash connect={connect} loading={loading} publicKey={publicKey} />;
}

