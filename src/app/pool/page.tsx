"use client";

import { AddressInput } from "@/components/address-input";
import { cleanSolanaAddress } from "@/lib/solana-address";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Droplets } from "lucide-react";
import { Connection, Transaction } from "@solana/web3.js";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { AnimatedIcon } from "@/components/animated-icon";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { broadcastSignedTx, cosignAndBroadcastTx } from "@/lib/broadcast-tx";
import { verifyPoolTx } from "@/lib/verify-tx";
import { friendlyError } from "@/lib/friendly-errors";
import { fetchWalletTokens, NATIVE_SOL_MINT, USDC_MAINNET, type WalletToken } from "@/lib/wallet-tokens";
import {
  DEFAULT_FEE_BPS,
  FEE_TIERS_BPS,
  QUOTES,
  SOL_RESERVE_LAMPORTS,
  balanceError,
  compactNumber,
  formatRaw,
  impliedFdv,
  initialPrice,
  isMintAddress,
  jupiterBuyUrl,
  meteoraPoolUrl,
  parseUiAmount,
  pctOf,
  solscanTxUrl,
  type FeeTierBps,
  type QuoteSymbol,
} from "@/lib/pool/damm";
import { SolUsd } from "@/components/sol-balance";

type Info = {
  ok: true;
  mint: string;
  decimals: number;
  supply: string;
  baseBalance: string;
  solLamports: string;
  usdcBalance: string;
  pools: { quote: QuoteSymbol; pool: string; exists: boolean; meteoraUrl: string }[];
  name: string | null;
  symbol: string | null;
  icon: string | null;
  solUsd: number | null;
};

type Status = "idle" | "auth" | "building" | "signing" | "sending" | "confirming" | "done" | "error";

const STATUS_LABEL: Record<Status, string> = {
  idle: "Create pool",
  auth: "Confirm with Face ID…",
  building: "Preparing pool…",
  signing: "Approve in your wallet…",
  sending: "Sending…",
  confirming: "Confirming on Solana…",
  done: "Created",
  error: "Create pool",
};

type Done = { pool: string; signature: string; mint: string; symbol: string; quote: QuoteSymbol; lock: boolean };

const input =
  "w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-[16px] sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-white/30 focus:outline-none focus:border-orange-400/60 focus:ring-1 focus:ring-orange-400/30 transition disabled:opacity-50";
const label = "block text-xs font-semibold text-gray-600 dark:text-white/60 mb-1.5";
const chip =
  "rounded-lg border border-black/10 dark:border-white/10 px-2.5 py-1 text-xs font-medium disabled:opacity-40";

function CopyButton({ value }: { value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        });
      }}
      className="shrink-0 rounded-lg border border-black/10 dark:border-white/10 px-2.5 py-1.5 text-xs font-medium flex items-center gap-1"
    >
      {ok ? <Check size={13} /> : <Copy size={13} />}
      {ok ? "Copied" : "Copy"}
    </button>
  );
}

export default function PoolPage() {
  const { publicKey, walletLabel, walletKind, connect, connectExternal, loading: walletLoading, refreshBalance, balance } = useWallet();
  const { network, rpc, rotateMainnetRpc } = useNetwork();

  const [mintInput, setMintInput] = useState("");
  const [mint, setMint] = useState("");
  const [info, setInfo] = useState<Info | null>(null);
  const [infoErr, setInfoErr] = useState<string | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [tokens, setTokens] = useState<WalletToken[]>([]);
  const [quote, setQuote] = useState<QuoteSymbol>("SOL");
  const [baseAmount, setBaseAmount] = useState("");
  const [quoteAmount, setQuoteAmount] = useState("");
  const [feeBps, setFeeBps] = useState<FeeTierBps>(DEFAULT_FEE_BPS);
  const [lock, setLock] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [rentLamports, setRentLamports] = useState<number | null>(null);

  const busy = status !== "idle" && status !== "error" && status !== "done";

  // Pre-fill from ?mint=
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("mint")?.trim();
    if (m && isMintAddress(m)) {
      setMintInput(m);
      setMint(m);
    }
  }, []);

  // Wallet SPL tokens for the picker
  useEffect(() => {
    if (!publicKey || network !== "mainnet") {
      setTokens([]);
      return;
    }
    let alive = true;
    fetchWalletTokens(new Connection(rpc, "confirmed"), publicKey, { solBalance: balance })
      .then((list) => {
        if (alive) setTokens(list.filter((t) => t.mint !== NATIVE_SOL_MINT && t.mint !== USDC_MAINNET && !t.isNativeSol));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [publicKey, rpc, network, balance]);

  // `background` refreshes keep the current info on screen (no "Loading…" flash)
  // and ask the API for fresh balances (bypass its 15s cache).
  const infoSeq = useRef(0);
  const loadInfo = useCallback(
    async (opts?: { background?: boolean }) => {
      const background = !!opts?.background;
      if (!mint) {
        setInfo(null);
        return;
      }
      const seq = ++infoSeq.current;
      if (!background) {
        setLoadingInfo(true);
        setInfoErr(null);
      }
      try {
        const q = new URLSearchParams({ mint });
        if (publicKey) q.set("owner", publicKey);
        if (background) q.set("fresh", "1");
        const res = await fetch(`/api/pool/info?${q}`, { cache: "no-store" });
        const j = (await res.json().catch(() => ({}))) as Info | { ok: false; error?: string };
        if (seq !== infoSeq.current) return; // a newer load started
        if (!res.ok || !j.ok) throw new Error((j as { error?: string }).error || "Could not load token");
        setInfo(j);
        if (background) setInfoErr(null);
      } catch (e) {
        if (seq !== infoSeq.current || background) return; // keep last good balances on a background error
        setInfo(null);
        setInfoErr(e instanceof Error ? e.message : "Could not load token");
      } finally {
        if (!background && seq === infoSeq.current) setLoadingInfo(false);
      }
    },
    [mint, publicKey],
  );

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  // Wallet balances shown here ("you hold", "Balance:", % chips, balance checks)
  // come from /api/pool/info, not the shared wallet context. Refresh them the same
  // way the rest of the app refreshes: every 15s (the context poll interval), when
  // the tab regains focus / becomes visible, and after a pool transaction.
  const [tokenTick, setTokenTick] = useState(0);
  const refreshPoolBalances = useCallback(() => {
    void refreshBalance();
    void loadInfo({ background: true });
    setTokenTick((t) => t + 1);
  }, [refreshBalance, loadInfo]);

  useEffect(() => {
    if (!publicKey || !mint) return;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refreshPoolBalances();
    }, 15000);
    const onFocus = () => refreshPoolBalances();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshPoolBalances();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [publicKey, mint, refreshPoolBalances]);

  const onMintInput = (v: string) => {
    const t = cleanSolanaAddress(v);
    setMintInput(t);
    setInfo(null);
    setInfoErr(null);
    if (!t) setMint("");
    else if (isMintAddress(t)) setMint(t);
    else {
      setMint("");
      setInfoErr("Enter a valid token mint address");
    }
  };

  const q = QUOTES[quote];
  const dec = info?.decimals ?? 0;
  const baseRaw = info ? parseUiAmount(baseAmount, dec) : null;
  const quoteRaw = parseUiAmount(quoteAmount, q.decimals);
  const baseBal = info ? parseUiAmount(info.baseBalance, dec) ?? BigInt(0) : BigInt(0);
  const supplyRaw = info ? parseUiAmount(info.supply, dec) ?? BigInt(0) : BigInt(0);
  const solLamports = info ? BigInt(info.solLamports) : BigInt(0);
  const usdcBal = info ? parseUiAmount(info.usdcBalance, 6) ?? BigInt(0) : BigInt(0);
  const existing = info?.pools.find((p) => p.quote === quote && p.exists) || null;
  const symbol = info?.symbol || "tokens";

  const price = baseRaw && quoteRaw && baseRaw > BigInt(0) && quoteRaw > BigInt(0) ? initialPrice(baseRaw, dec, quoteRaw, q.decimals) : 0;
  const quoteUsd = quote === "USDC" ? 1 : info?.solUsd ?? null;
  const fdvQuote = price > 0 ? impliedFdv(price, supplyRaw, dec) : 0;

  const validation = useMemo(() => {
    if (!info) return null;
    if (!baseAmount.trim() && !quoteAmount.trim()) return null;
    if (baseRaw === null) return `Use at most ${dec} decimals for the token amount`;
    if (quoteRaw === null) return `Use at most ${q.decimals} decimals for ${quote}`;
    if (baseRaw <= BigInt(0)) return "Enter how many tokens to add";
    const minRaw = parseUiAmount(String(q.min), q.decimals)!;
    if (quoteRaw < minRaw) return `Add at least ${q.min} ${quote}`;
    if (!publicKey) return null;
    return balanceError({ quote, baseRaw, quoteRaw, baseBalance: baseBal, solLamports, usdcBalance: usdcBal, symbol });
  }, [info, baseAmount, quoteAmount, baseRaw, quoteRaw, dec, q, quote, publicKey, baseBal, solLamports, usdcBal, symbol]);

  const canSubmit =
    !busy && !!info && !existing && !!baseRaw && !!quoteRaw && baseRaw > BigInt(0) && quoteRaw > BigInt(0) && !validation;

  // Estimated rent/network cost: server-measured after a build, else the reserve.
  const rentEstimate = rentLamports != null ? rentLamports : Number(SOL_RESERVE_LAMPORTS);

  const handleCreate = async () => {
    if (!publicKey || !info || !canSubmit) return;
    if (network !== "mainnet") {
      setError("Switch to mainnet to create a pool.");
      setStatus("error");
      return;
    }
    setError(null);
    try {
      let passkey: import("@solana/web3.js").Keypair | null = null;
      if (walletKind !== "external") {
        setStatus("auth");
        const { keypair } = await getPasskeyKeypair(publicKey);
        if (keypair.publicKey.toBase58() !== publicKey) {
          throw new Error(`That passkey belongs to a different wallet. Pick the passkey for ${walletLabel || publicKey}.`);
        }
        passkey = keypair;
      }

      setStatus("building");
      const res = await fetch("/api/pool/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: publicKey,
          signFirst: !passkey,
          baseMint: info.mint,
          quote,
          baseAmount,
          quoteAmount,
          feeBps,
          lockLiquidity: lock,
        }),
      });
      const built = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        transaction?: string;
        cosignToken?: string;
        pool?: string;
        blockhash?: string;
        lastValidBlockHeight?: number;
        estimatedRentLamports?: number;
      };
      if (!res.ok || !built.ok || !built.transaction || !built.pool) throw new Error(built.error || "Could not prepare pool");
      if (typeof built.estimatedRentLamports === "number") setRentLamports(built.estimatedRentLamports);

      const tx = Transaction.from(Buffer.from(built.transaction, "base64"));
      // Never sign a server-built tx we have not checked against what the user asked for.
      verifyPoolTx(tx, { user: publicKey, baseMint: info.mint, quote, quoteRaw: quoteRaw!, lockLiquidity: lock });
      let signed: Transaction;
      if (passkey) {
        tx.partialSign(passkey);
        signed = tx;
      } else {
        setStatus("signing");
        const { signTransactionWithInjected } = await import("@/lib/external-wallet");
        signed = await signTransactionWithInjected(tx);
      }

      setStatus("sending");
      const signature =
        !passkey && built.cosignToken
          ? await cosignAndBroadcastTx(signed, built.cosignToken)
          : await broadcastSignedTx(
              signed.serialize({ requireAllSignatures: true, verifySignatures: false }),
              { rpc, rotateMainnetRpc, skipPreflight: false },
            );

      setStatus("confirming");
      const connection = new Connection(rpc, "confirmed");
      if (built.blockhash && built.lastValidBlockHeight != null) {
        await connection.confirmTransaction(
          { signature, blockhash: built.blockhash, lastValidBlockHeight: built.lastValidBlockHeight },
          "confirmed",
        );
      } else {
        await connection.confirmTransaction(signature, "confirmed");
      }

      setDone({ pool: built.pool, signature, mint: info.mint, symbol: (info.symbol || "").toUpperCase(), quote, lock });
      setStatus("done");
      refreshPoolBalances();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/cancel|notallowed|denied|reject/i.test(msg) ? "Cancelled. Nothing was created." : friendlyError(e, msg));
      setStatus("error");
    }
  };

  if (done) {
    const links = [
      { href: meteoraPoolUrl(done.pool), label: "Pool on Meteora" },
      { href: solscanTxUrl(done.signature), label: "Transaction on Solscan" },
      { href: jupiterBuyUrl(done.mint), label: "Buy on Jupiter" },
    ];
    return (
      <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <main className="flex-1 w-full max-w-md mx-auto px-4 pt-6 sm:pt-10 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-12">
          <PageTransition>
            <div className="space-y-5" data-testid="pool-success">
              <div className="text-center space-y-2">
                <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/15 flex items-center justify-center">
                  <Check className="text-emerald-500" size={28} />
                </div>
                <h1 className="text-2xl font-bold tracking-tight">{done.symbol ? `$${done.symbol}` : "Your"} pool is live</h1>
                <p className="text-sm text-gray-500 dark:text-white/50">
                  Meteora DAMM v2 · {done.symbol || "token"}/{done.quote}
                  {done.lock ? " · liquidity locked" : ""}
                </p>
              </div>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-2">
                <p className="text-xs font-semibold text-gray-500 dark:text-white/50">Pool address</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 break-all text-sm font-mono">{done.pool}</code>
                  <CopyButton value={done.pool} />
                </div>
              </div>
              <div className="grid gap-2 text-sm">
                {links.map((l) => (
                  <a
                    key={l.href}
                    href={l.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between rounded-xl border border-black/10 dark:border-white/10 px-4 py-3 hover:border-orange-400/50"
                  >
                    {l.label}
                    <ExternalLink size={14} className="text-gray-400" />
                  </a>
                ))}
              </div>
            </div>
          </PageTransition>
        </main>
      </div>
    );
  }

  const primaryLabel = !publicKey ? (walletLoading ? "Connecting…" : "Connect wallet to continue") : STATUS_LABEL[status];
  const onPrimary = () => {
    if (!publicKey) void connect();
    else void handleCreate();
  };
  const primaryDisabled = publicKey ? !canSubmit : walletLoading;

  const setBasePct = (pct: number) => {
    if (!info) return;
    setBaseAmount(formatRaw(pctOf(baseBal, pct), dec));
  };

  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-4 sm:pt-8 pb-[calc(10rem+env(safe-area-inset-bottom))] sm:pb-12">
        <PageTransition>
          <div className="space-y-4">
            <div className="text-center space-y-1">
              <AnimatedIcon icon={Droplets} size={26} className="text-orange-500" />
              <h1 className="text-2xl font-bold tracking-tight">Create a liquidity pool</h1>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-white/50">
                Meteora DAMM v2. You pay the liquidity and pool rent from your wallet.
              </p>
            </div>

            <div>
              <label className={label} htmlFor="pool-mint">Your token</label>
              <AddressInput
                id="pool-mint"
                className={input}
                placeholder="Paste a token mint address"
                value={mintInput}
                onValueChange={onMintInput}
                disabled={busy}
                data-testid="pool-mint"
              />
              {tokens.length > 0 && (
                <select
                  className={`${input} mt-2`}
                  value={tokens.some((t) => t.mint === mint) ? mint : ""}
                  onChange={(e) => e.target.value && onMintInput(e.target.value)}
                  disabled={busy}
                  aria-label="Pick from your wallet"
                >
                  <option value="">Pick from your wallet…</option>
                  {tokens.map((t) => (
                    <option key={t.mint} value={t.mint}>
                      {t.symbol} · {t.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                    </option>
                  ))}
                </select>
              )}
              {loadingInfo && <p className="text-xs text-gray-500 mt-1.5">Loading token…</p>}
              {infoErr && <p className="text-xs text-red-500 mt-1.5">{infoErr}</p>}
              {info && (
                <p className="text-xs text-gray-500 dark:text-white/50 mt-1.5">
                  {info.name || info.symbol || "Token"} · supply {compactNumber(Number(info.supply))}
                  {publicKey ? ` · you hold ${compactNumber(Number(info.baseBalance))}` : ""}
                </p>
              )}
            </div>

            {info && (
              <>
                <div>
                  <span className={label}>Quote token</span>
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Quote token">
                    {(["SOL", "USDC"] as QuoteSymbol[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        role="radio"
                        aria-checked={quote === s}
                        disabled={busy}
                        onClick={() => setQuote(s)}
                        className={`rounded-xl border px-4 py-2.5 text-sm font-semibold ${
                          quote === s ? "border-orange-400 bg-orange-500/10" : "border-black/10 dark:border-white/10"
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  {existing && (
                    <p className="text-xs text-red-500 mt-1.5">
                      A {symbol}/{quote} DAMM v2 pool already exists.{" "}
                      <a className="underline" href={existing.meteoraUrl} target="_blank" rel="noopener noreferrer">
                        Open on Meteora
                      </a>
                    </p>
                  )}
                </div>

                <div>
                  <label className={label} htmlFor="pool-base">Tokens to add ({symbol})</label>
                  <input
                    id="pool-base"
                    className={input}
                    inputMode="decimal"
                    placeholder="0.0"
                    value={baseAmount}
                    onChange={(e) => setBaseAmount(e.target.value)}
                    disabled={busy}
                    data-testid="pool-base-amount"
                  />
                  <div className="flex gap-2 mt-2">
                    {[10, 25, 50, 100].map((p) => (
                      <button key={p} type="button" className={chip} disabled={busy || !publicKey || baseBal <= BigInt(0)} onClick={() => setBasePct(p)}>
                        {p}%
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className={label} htmlFor="pool-quote">{quote} to add</label>
                  <input
                    id="pool-quote"
                    className={input}
                    inputMode="decimal"
                    placeholder="0.0"
                    value={quoteAmount}
                    onChange={(e) => setQuoteAmount(e.target.value)}
                    disabled={busy}
                    data-testid="pool-quote-amount"
                  />
                  {publicKey && (
                    <p className="text-xs text-gray-500 mt-1.5">
                      Balance: {quote === "SOL" ? formatRaw(solLamports, 9) : info.usdcBalance} {quote}
                      {quote === "SOL" && <SolUsd sol={Number(solLamports) / 1e9} />}
                    </p>
                  )}
                </div>

                <div>
                  <span className={label}>Swap fee</span>
                  <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Swap fee">
                    {FEE_TIERS_BPS.map((b) => (
                      <button
                        key={b}
                        type="button"
                        role="radio"
                        aria-checked={feeBps === b}
                        disabled={busy}
                        onClick={() => setFeeBps(b)}
                        className={`rounded-xl border px-2 py-2 text-sm font-semibold ${
                          feeBps === b ? "border-orange-400 bg-orange-500/10" : "border-black/10 dark:border-white/10"
                        }`}
                      >
                        {b / 100}%
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-3 py-1 cursor-pointer select-none">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">Lock liquidity permanently</p>
                    <p className="text-xs text-gray-500 dark:text-white/45 mt-0.5">
                      You can never withdraw this liquidity. You still earn the trading fees.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={lock}
                    aria-label="Lock liquidity permanently"
                    disabled={busy}
                    onClick={() => setLock(!lock)}
                    className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${lock ? "bg-orange-500" : "bg-black/15 dark:bg-white/15"}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${lock ? "translate-x-5" : ""}`} />
                  </button>
                </label>

                <div className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-1.5 text-sm" data-testid="pool-summary">
                  <div className="flex justify-between">
                    <span className="text-gray-500 dark:text-white/50">Initial price</span>
                    <span className="font-medium">
                      {price > 0 ? `${compactNumber(price)} ${quote}` : "—"}
                      {price > 0 && quoteUsd ? ` (~$${compactNumber(price * quoteUsd)})` : ""}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500 dark:text-white/50">Implied market cap (FDV)</span>
                    <span className="font-medium">
                      {price > 0 ? `${compactNumber(fdvQuote)} ${quote}` : "—"}
                      {price > 0 && quoteUsd ? ` (~$${compactNumber(fdvQuote * quoteUsd)})` : ""}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500 dark:text-white/50">Pool rent + network fee</span>
                    <span className="font-medium">
                      ~{formatRaw(BigInt(Math.round(rentEstimate)), 9)} SOL
                      {info.solUsd ? ` (~$${compactNumber((rentEstimate / 1e9) * info.solUsd)})` : ""}
                    </span>
                  </div>
                </div>
              </>
            )}

            {validation && <p className="text-sm text-red-500" data-testid="pool-validation">{validation}</p>}
            {error && <p className="text-sm text-red-500" data-testid="pool-error">{error}</p>}

            {!publicKey && !walletLoading && (
              <p className="text-center text-xs text-gray-500">
                Have Phantom or another wallet?{" "}
                <button type="button" className="underline font-medium" onClick={() => void connectExternal()}>
                  Connect browser wallet
                </button>
              </p>
            )}

            <div className="hidden sm:block">
              <button
                type="button"
                onClick={onPrimary}
                disabled={primaryDisabled}
                data-testid="pool-submit"
                className="w-full rounded-2xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2"
              >
                {busy && <Spinner size={16} className="w-4 h-4" />}
                {primaryLabel}
              </button>
            </div>
          </div>
        </PageTransition>
      </main>

      <div className="sm:hidden fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 px-3 pb-2 pt-2 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-black dark:via-black/95 pointer-events-none">
        <button
          type="button"
          onClick={onPrimary}
          disabled={primaryDisabled}
          className="pointer-events-auto w-full rounded-2xl bg-orange-500 active:bg-orange-400 disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2 shadow-lg shadow-orange-500/25"
        >
          {busy && <Spinner size={16} className="w-4 h-4" />}
          {primaryLabel}
        </button>
      </div>
    </div>
  );
}
