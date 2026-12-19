"use client";

import { useEffect, useRef, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useBrand, useWalletSheet } from "@/components/terminal/terminal-shell";
import { useTerminalWallet } from "@/components/terminal/terminal-wallet";
import { ErrorBox } from "@/components/terminal/terminal-ui";
import {
  BUY_MAX_USD,
  BUY_MIN_USD,
  USDC_DECIMALS,
  b64ToBytes,
  bytesToB64,
  fmtNum,
  fromBaseUnits,
  terminal,
  toBaseUnits,
  type Quote,
  type TerminalToken,
  type TradeBody,
} from "@/lib/vibed-terminal";

/** Read-only placeholder used only to preview a quote before a wallet connects. Never used for /build or /submit. */
const PREVIEW_WALLET = "11111111111111111111111111111111";
const QUICK_USD = [10, 25, 50, 100];

type Step = "idle" | "building" | "signing" | "sending";

export function TradePanel({ token }: { token: TerminalToken }) {
  const { active } = useTerminalWallet();
  const { open: openWallet } = useWalletSheet();
  const { accent, config } = useBrand();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [usd, setUsd] = useState("25");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const busy = useRef(false);

  const decimals = token.decimals ?? 0;
  const wallet = active?.address ?? null;
  const maxUsd = Math.min(BUY_MAX_USD, token.maxBuyUsd && token.maxBuyUsd > 0 ? token.maxBuyUsd : BUY_MAX_USD);

  let inputErr: string | null = null;
  let body: Omit<TradeBody, "wallet"> | null = null;
  if (side === "buy") {
    const n = Number(usd);
    if (!usd.trim()) inputErr = null;
    else if (!Number.isFinite(n)) inputErr = "Enter a dollar amount.";
    else if (n < BUY_MIN_USD || n > maxUsd) inputErr = "Buy between $" + BUY_MIN_USD + " and $" + fmtNum(maxUsd) + " USDC.";
    else body = { mint: token.mint, side, usd: Math.round(n * 100) / 100 };
  } else {
    if (token.decimals == null) inputErr = "Loading token details…";
    else if (amount.trim()) {
      const raw = toBaseUnits(amount, decimals);
      if (raw == null) inputErr = "Enter an amount with up to " + decimals + " decimals.";
      else if (raw === "0") inputErr = "Enter more than 0.";
      else body = { mint: token.mint, side, amount: raw };
    }
  }
  const bodyKey = body ? JSON.stringify(body) : "";

  useEffect(() => {
    setQuote(null);
    setQuoteErr(null);
    if (!bodyKey) {
      setQuoting(false);
      return;
    }
    const b = JSON.parse(bodyKey) as Omit<TradeBody, "wallet">;
    const ac = new AbortController();
    setQuoting(true);
    const run = () =>
      terminal
        .quote({ ...b, wallet: wallet ?? PREVIEW_WALLET }, ac.signal)
        .then((q) => {
          setQuote(q);
          setQuoteErr(null);
        })
        .catch((e: Error) => e.name !== "AbortError" && setQuoteErr(e.message))
        .finally(() => !ac.signal.aborted && setQuoting(false));
    const t = setTimeout(run, 400);
    const id = setInterval(run, 20_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
      ac.abort();
    };
  }, [bodyKey, wallet]);

  const outDecimals = side === "buy" ? decimals : USDC_DECIMALS;
  const outSymbol = side === "buy" ? token.symbol : "USDC";
  const fee = quote?.feeOut ? fromBaseUnits(quote.feeOut, USDC_DECIMALS) : null;
  const gross = side === "buy" && body?.usd ? body.usd : quote ? fromBaseUnits(quote.amountOut, USDC_DECIMALS) + (fee ?? 0) : null;
  const feePct = fee != null && gross ? (fee / gross) * 100 : (config?.fee_percent ?? null);

  async function trade() {
    if (busy.current) return;
    if (!wallet) return openWallet();
    if (!body) return;
    if (!active) return openWallet();
    const signer = active;
    busy.current = true;
    setTradeErr(null);
    setSig(null);
    try {
      setStep("building");
      const req: TradeBody = { ...body, wallet };
      const built = await terminal.build(req);
      setStep("signing");
      // Sign exactly what /build returned. Never modify the transaction.
      const tx = VersionedTransaction.deserialize(b64ToBytes(built.transaction));
      const signed = await signer.sign(tx);
      setStep("sending");
      const res = await terminal.submit({
        wallet,
        mint: token.mint,
        signed_transaction: bytesToB64(signed.serialize()),
        fingerprint: built.fingerprint,
      });
      setSig(res.signature);
      if (side === "sell") setAmount("");
    } catch (e) {
      const m = (e as Error)?.message || "";
      setTradeErr(/reject|cancel|declin/i.test(m) ? "You cancelled the trade in your wallet." : m || "Trade failed. Please try again.");
    } finally {
      busy.current = false;
      setStep("idle");
    }
  }

  const label =
    step === "building"
      ? "Preparing…"
      : step === "signing"
        ? active?.kind === "passkey"
          ? "Confirm with Face ID…"
          : "Confirm in your wallet…"
        : step === "sending"
          ? "Sending…"
          : !wallet
            ? "Connect wallet to trade"
            : side === "buy"
              ? "Buy " + token.symbol
              : "Sell " + token.symbol;
  const disabled = step !== "idle" || (!!wallet && (!body || !quote || quoting));
  const ring = { ["--tw-ring-color" as string]: accent };

  return (
    <section aria-label="Buy and sell" className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div role="tablist" className="mb-4 grid grid-cols-2 gap-1 rounded-full bg-white/[0.05] p-1">
        {(["buy", "sell"] as const).map((s) => (
          <motion.button
            key={s}
            type="button"
            role="tab"
            aria-selected={side === s}
            whileTap={{ scale: 0.97 }}
            onClick={() => {
              setSide(s);
              setTradeErr(null);
              setSig(null);
            }}
            className={
              "relative min-h-[44px] rounded-full text-sm font-bold capitalize transition-colors " +
              (side === s ? (s === "buy" ? "text-black" : "text-white on-accent") : "text-white/60 hover:text-white/85")
            }
          >
            {side === s && (
              <motion.span
                layoutId="trade-side-pill"
                aria-hidden
                className={"absolute inset-0 rounded-full " + (s === "buy" ? "bg-emerald-500" : "bg-red-500")}
                transition={{ type: "spring", stiffness: 560, damping: 40, mass: 0.7 }}
              />
            )}
            <span className="relative z-10">{s}</span>
          </motion.button>
        ))}
      </div>

      <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={side}
        initial={{ opacity: 0, x: side === "buy" ? -8 : 8 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: side === "buy" ? 8 : -8 }}
        transition={{ duration: 0.15, ease: "easeOut" }}
      >
      {side === "buy" ? (
        <>
          <label htmlFor="trade-usd" className="mb-1.5 block text-sm font-semibold text-white/80">
            You pay (USDC)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/50">$</span>
            <input
              id="trade-usd"
              value={usd}
              onChange={(e) => setUsd(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              autoComplete="off"
              className="min-h-[52px] w-full rounded-2xl border border-white/12 bg-white/[0.04] pl-8 pr-4 text-base tabular-nums text-white focus:outline-none focus:ring-2"
              style={ring}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_USD.filter((v) => v <= maxUsd).map((v) => (
              <button key={v} type="button" onClick={() => setUsd(String(v))} className="min-h-[44px] rounded-full bg-white/[0.06] px-4 text-sm font-semibold hover:bg-white/[0.12]">
                {"$" + v}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <label htmlFor="trade-amount" className="mb-1.5 block text-sm font-semibold text-white/80">
            You sell ({token.symbol})
          </label>
          <input
            id="trade-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.0"
            className="min-h-[52px] w-full rounded-2xl border border-white/12 bg-white/[0.04] px-4 text-base tabular-nums text-white placeholder:text-white/30 focus:outline-none focus:ring-2"
            style={ring}
          />
          <p className="mt-1.5 text-xs text-white/45">Paid out in USDC.</p>
        </>
      )}
      </motion.div>
      </AnimatePresence>

      {inputErr ? <p className="mt-3 text-sm text-amber-300">{inputErr}</p> : null}

      <div className="mt-4 space-y-2 rounded-2xl bg-white/[0.04] p-3 text-sm" aria-live="polite">
        {quoting && !quote ? (
          <div className="space-y-2" role="status" aria-label="Getting quote">
            <span className="block h-4 w-2/3 animate-pulse rounded bg-white/10" />
            <span className="block h-3.5 w-1/2 animate-pulse rounded bg-white/[0.07]" />
            <span className="block h-3.5 w-1/3 animate-pulse rounded bg-white/[0.07]" />
          </div>
        ) : quote ? (
          <>
            <div className="flex justify-between gap-3">
              <span className="text-white/60">You get</span>
              <span className="text-right font-bold tabular-nums" data-testid="quote-out">
                {fmtNum(fromBaseUnits(quote.amountOut, outDecimals))} {outSymbol}
              </span>
            </div>
            {quote.minAmountOut && (
              <div className="flex justify-between gap-3">
                <span className="text-white/60">Minimum received</span>
                <span className="tabular-nums">
                  {fmtNum(fromBaseUnits(quote.minAmountOut, outDecimals))} {outSymbol}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <span className="text-white/60">Fee</span>
              <span className="tabular-nums" data-testid="quote-fee">
                {fee != null ? "$" + fee.toFixed(fee < 0.01 ? 4 : 2) + " USDC" : "—"}
                {feePct != null ? " (" + feePct.toFixed(2) + "%)" : ""}
              </span>
            </div>
            {quote.route && quote.route.length > 0 && (
              <div className="flex justify-between gap-3">
                <span className="text-white/60">Route</span>
                <span className="truncate text-right text-white/80">{quote.route.join(" → ")}</span>
              </div>
            )}
            {!wallet && <p className="pt-1 text-xs text-white/45">Preview price. Connect a wallet to trade.</p>}
          </>
        ) : quoteErr ? (
          <ErrorBox msg={quoteErr} />
        ) : (
          <p className="text-white/45">Enter an amount to see what you get.</p>
        )}
      </div>

      <motion.button
        type="button"
        onClick={trade}
        disabled={disabled}
        aria-busy={step !== "idle"}
        whileTap={disabled ? undefined : { scale: 0.97 }}
        className="mt-4 inline-flex min-h-[52px] w-full items-center justify-center rounded-full text-base font-bold text-white transition-opacity disabled:opacity-50"
        style={{ background: accent }}
      >
        {label}
      </motion.button>

      <AnimatePresence initial={false}>
      {tradeErr && (
        <motion.div
          key="trade-err"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="mt-3"
        >
          <ErrorBox msg={tradeErr} />
        </motion.div>
      )}
      {sig && (
        <motion.div
          key="trade-sig"
          initial={{ opacity: 0, scale: 0.97, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ type: "spring", stiffness: 480, damping: 34 }}
          className="mt-3 rounded-2xl bg-emerald-500/10 p-3 text-sm"
        >
          <p className="flex items-center gap-2 font-semibold text-emerald-300">
            <CheckCircle2 size={16} /> Trade confirmed
          </p>
          <p className="mt-1 break-all font-mono text-xs text-white/70">{sig}</p>
          <a
            href={"https://solscan.io/tx/" + sig}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white/10 px-4 font-semibold text-white hover:bg-white/20"
          >
            View on Solscan <ExternalLink size={14} />
          </a>
        </motion.div>
      )}
      </AnimatePresence>
      <p className="mt-3 text-xs text-white/40">You need USDC to buy and a little SOL for the network fee. Your wallet signs every trade.</p>
    </section>
  );
}
