"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, DollarSign } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { friendlyError } from "@/lib/friendly-errors";
import { cleanSolanaAddress, isValidSolanaAddress } from "@/lib/solana-address";
import { isMoonpayWidgetUrl, shortAddress, type MoonpayMode } from "@/lib/ramp";

const PRIMARY_CTA =
  "w-full bg-[#8D54FF] hover:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold rounded-xl px-4 py-3.5 transition cursor-pointer flex items-center justify-center gap-2";

/**
 * MoonPay Hosted buy (on-ramp) + sell (off-ramp to bank) card.
 * Asks POST /api/moonpay/widget for a signed URL and opens it in the same tab
 * (Apple Pay on iPhone needs same-tab checkout).
 */
export function MoonpayBuySellCard({
  wallet: fixedWallet,
  allowWalletInput = false,
  initialMode = "buy",
  initialWallet,
}: {
  wallet?: string | null;
  allowWalletInput?: boolean;
  initialMode?: MoonpayMode;
  /** Prefill for the wallet input (allowWalletInput only). */
  initialWallet?: string | null;
}) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [testMode, setTestMode] = useState(false);
  const [mode, setMode] = useState<MoonpayMode>(initialMode);
  const [asset, setAsset] = useState<"SOL" | "USDC">("SOL");
  const [amount, setAmount] = useState("");
  const [typedWallet, setTypedWallet] = useState(initialWallet || "");
  const walletTouched = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"buy" | "sell" | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/moonpay/widget", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ configured?: boolean; testMode?: boolean }>)
      .then((d) => {
        if (cancelled) return;
        setConfigured(d.configured === true);
        setTestMode(d.testMode === true);
      })
      .catch(() => {
        if (!cancelled) setConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const m = q.get("moonpay");
      if (m === "done") setDone("buy");
      if (m === "sold") setDone("sell");
      if (q.get("mode") === "sell") setMode("sell");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (allowWalletInput && initialWallet && !walletTouched.current) setTypedWallet(initialWallet);
  }, [allowWalletInput, initialWallet]);

  const wallet = allowWalletInput ? cleanSolanaAddress(typedWallet.trim()) : fixedWallet || "";

  const open = useCallback(async () => {
    setError(null);
    setFallbackUrl(null);
    if (!isValidSolanaAddress(wallet)) {
      setError("Enter a valid Solana wallet address.");
      return;
    }
    let amt: number | undefined;
    if (amount.trim()) {
      const n = Number(amount);
      if (!Number.isFinite(n) || n <= 0) {
        setError("Amount must be a positive number.");
        return;
      }
      if (mode === "buy" && (n < 5 || n > 50_000)) {
        setError("Amount must be between A$5 and A$50,000.");
        return;
      }
      amt = n;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/moonpay/widget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet,
          mode,
          asset,
          fiatCurrency: "AUD",
          ...(amt != null ? (mode === "buy" ? { fiatAmount: amt } : { amount: amt }) : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; widgetUrl?: string; error?: string };
      if (!res.ok || !data.ok || !isMoonpayWidgetUrl(data.widgetUrl)) {
        throw new Error(data.error || "Could not open MoonPay.");
      }
      setFallbackUrl(data.widgetUrl);
      window.location.assign(data.widgetUrl);
    } catch (e) {
      setError(friendlyError(e, "Could not open MoonPay."));
      setBusy(false);
    }
  }, [wallet, amount, mode, asset]);

  if (configured !== true) return null;

  const seg = (active: boolean) =>
    `flex-1 text-sm font-semibold rounded-lg px-3 py-2.5 transition cursor-pointer ${
      active ? "bg-[#8D54FF] text-white" : "bg-black/5 dark:bg-white/5 text-gray-700 dark:text-white/60"
    }`;

  return (
    <div className="bg-[#8D54FF]/5 border border-[#8D54FF]/30 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
          {mode === "buy" ? <DollarSign size={16} className="text-[#8D54FF]" /> : <ArrowLeftRight size={16} className="text-[#8D54FF]" />}
          {mode === "buy" ? "Buy SOL or USDC" : "Sell SOL or USDC to bank"}
        </p>
        <span className="text-[10px] uppercase tracking-wide font-semibold text-[#8D54FF] bg-[#8D54FF]/10 px-2 py-0.5 rounded-full">
          MoonPay · AUD{testMode ? " · test" : ""}
        </span>
      </div>

      <div className="flex gap-2" role="group" aria-label="Buy or sell">
        <button type="button" onClick={() => { setMode("buy"); setError(null); }} aria-pressed={mode === "buy"} className={seg(mode === "buy")}>
          Buy
        </button>
        <button type="button" onClick={() => { setMode("sell"); setError(null); }} aria-pressed={mode === "sell"} className={seg(mode === "sell")}>
          Sell
        </button>
      </div>

      <p className="text-xs text-gray-600 dark:text-white/50 leading-relaxed">
        {mode === "buy"
          ? "Buy SOL or USDC on Solana with AUD via MoonPay (Apple Pay or card). Crypto is sent to your wallet."
          : "Sell SOL or USDC on Solana and get paid in AUD to your bank via MoonPay. If a sale is refunded, funds return to your wallet."}
      </p>

      {done && (
        <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 text-emerald-700 dark:text-emerald-300 text-xs">
          {done === "buy"
            ? "Thanks — if you finished checkout, crypto usually arrives within a few minutes."
            : "Thanks — if you finished selling, MoonPay pays out to your bank once your crypto deposit is confirmed."}
        </div>
      )}

      {allowWalletInput && (
        <label className="block space-y-1">
          <span className="text-xs text-gray-500 dark:text-white/40">
            {mode === "buy" ? "Send crypto to (Solana address)" : "Refund wallet (Solana address)"}
          </span>
          <input
            type="text"
            value={typedWallet}
            onChange={(e) => {
              walletTouched.current = true;
              setTypedWallet(e.target.value);
            }}
            placeholder="Your Solana wallet address"
            autoComplete="off"
            spellCheck={false}
            className="w-full px-3 py-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-sm font-mono text-gray-900 dark:text-white"
          />
        </label>
      )}
      {!allowWalletInput && fixedWallet && mode === "sell" && (
        <p className="text-xs text-gray-500 dark:text-white/40">
          Refund wallet: <span className="font-mono" title={fixedWallet}>{shortAddress(fixedWallet)}</span>
        </p>
      )}

      <div className="flex gap-2" role="group" aria-label={mode === "buy" ? "Asset to buy" : "Asset to sell"}>
        {(["SOL", "USDC"] as const).map((a) => (
          <button key={a} type="button" onClick={() => setAsset(a)} aria-pressed={asset === a} className={seg(asset === a)}>
            {a}
          </button>
        ))}
      </div>

      <label className="block space-y-1">
        <span className="text-xs text-gray-500 dark:text-white/40">
          {mode === "buy" ? "Amount (AUD, optional)" : `Amount (${asset}, optional)`}
        </span>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Choose on MoonPay"
          className="w-full px-3 py-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-sm text-gray-900 dark:text-white"
        />
      </label>

      <button type="button" onClick={() => void open()} disabled={busy || (!allowWalletInput && !fixedWallet)} className={PRIMARY_CTA}>
        {busy ? <Spinner size={16} /> : null}
        {mode === "buy" ? `Buy ${asset} with MoonPay` : `Sell ${asset} with MoonPay`}
      </button>

      {fallbackUrl && (
        <a href={fallbackUrl} className="block text-center text-sm font-semibold text-[#8D54FF] underline">
          Tap here if MoonPay doesn&apos;t open
        </a>
      )}
      {error && (
        <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 text-red-400 text-xs" role="alert">
          {error}
        </div>
      )}
      <p className="text-[11px] text-gray-400 dark:text-white/30">
        Powered by MoonPay. ID check by MoonPay. Opens in this tab.
      </p>
    </div>
  );
}
