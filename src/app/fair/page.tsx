"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  Image as ImageIcon,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import { PageTransition } from "@/components/page-transition";
import { ImageDropZone } from "@/components/image-drop";
import { SocialLinksInput } from "@/components/social-links-input";
import { AddressSkeleton } from "@/components/address-skeleton";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { uploadImage, uploadMetadata } from "@/lib/api";
import { friendlyError } from "@/lib/friendly-errors";
import {
  FAIR_CREATOR_PCT,
  FAIR_LP_PCT,
  FAIR_POOL_PCT,
  FAIR_WINDOW_MINUTES,
  type FairQuoteSymbol,
} from "@/lib/fair-launch";

type LaunchStage = "idle" | "uploading" | "launching" | "done" | "error";

interface VanityCategory {
  id: string;
  label: string;
  kind: "prefix" | "suffix";
  available: number;
}

interface LaunchResult {
  mint: string;
  network: "mainnet" | "devnet";
  creatorClaimed: boolean;
  signatures: string[];
}

export default function FairLaunchPage() {
  const { publicKey, connect, connectExternal } = useWallet();
  const { network, explorerUrl, toggle } = useNetwork();

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");

  const [vanityCats, setVanityCats] = useState<VanityCategory[]>([]);
  const [vanityLoading, setVanityLoading] = useState(true);
  const [vanityCategory, setVanityCategory] = useState("");

  const [showLimits, setShowLimits] = useState(false);
  const [quoteSymbol, setQuoteSymbol] = useState<FairQuoteSymbol>("SOL");
  const [minDepositSol, setMinDepositSol] = useState("");
  const [maxDepositSol, setMaxDepositSol] = useState("");

  const [stage, setStage] = useState<LaunchStage>("idle");
  const [stepLabel, setStepLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LaunchResult | null>(null);
  const [copiedMint, setCopiedMint] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/create/vanity", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok?: boolean; categories?: VanityCategory[] }>)
      .then((d) => {
        if (!alive) return;
        if (d.ok && Array.isArray(d.categories)) {
          setVanityCats(d.categories);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setVanityLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const acceptImage = (file: File) => {
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file (PNG, JPG, WebP, or GIF).");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Image must be under 5 MB.");
      return;
    }
    setError(null);
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setImagePreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const busy = stage === "uploading" || stage === "launching";
  const canSubmit = name.trim().length > 0 && symbol.trim().length > 0 && !busy;

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    const minVal = minDepositSol.trim() ? parseFloat(minDepositSol) : null;
    const maxVal = maxDepositSol.trim() ? parseFloat(maxDepositSol) : null;
    if (minVal !== null && (!Number.isFinite(minVal) || minVal <= 0)) {
      setError("Minimum deposit must be greater than 0 " + quoteSymbol + ".");
      return;
    }
    if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal <= 0)) {
      setError("Maximum deposit must be greater than 0 " + quoteSymbol + ".");
      return;
    }
    if (minVal !== null && maxVal !== null && minVal > maxVal) {
      setError("Minimum deposit cannot exceed maximum deposit.");
      return;
    }

    setError(null);
    setResult(null);

    try {
      let activePubkey = publicKey;
      if (!activePubkey) {
        activePubkey = await connect();
        if (!activePubkey) return;
      }

      setStage("uploading");
      setStepLabel("Uploading token logo & metadata…");

      let imageUrl = "";
      if (imageFile) {
        const up = await uploadImage(imageFile);
        imageUrl = up.url;
      }

      const meta = await uploadMetadata({
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        description: description.trim() || undefined,
        image: imageUrl || undefined,
        website: website.trim() || undefined,
        twitter: twitter.trim() || undefined,
        telegram: telegram.trim() || undefined,
      });

      setStage("launching");
      setStepLabel("Deploying Fair pool (sol.new pays all fees)…");

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 120_000);
      let res: Response;
      try {
        res = await fetch("/api/fair/launch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            name: name.trim(),
            symbol: symbol.trim().toUpperCase(),
            uri: meta.uri,
            creatorWallet: activePubkey,
            minDepositSol: minVal,
            maxDepositSol: maxVal,
            network,
            quoteMint: quoteSymbol,
            vanityCategory: vanityCategory || undefined,
          }),
        });
      } finally {
        window.clearTimeout(timeoutId);
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        mint?: string;
        network?: "mainnet" | "devnet";
        creatorClaimed?: boolean;
        signatures?: string[];
      };

      if (!res.ok || !data.ok || !data.mint) {
        throw new Error(data.error || "Launch failed");
      }

      setResult({
        mint: data.mint,
        network: data.network || network,
        creatorClaimed: Boolean(data.creatorClaimed),
        signatures: data.signatures || [],
      });
      setStage("done");
    } catch (err: unknown) {
      setError(friendlyError(err));
      setStage("error");
    }
  };

  const copyMint = async (mint: string) => {
    try {
      await navigator.clipboard.writeText(mint);
      setCopiedMint(true);
      setTimeout(() => setCopiedMint(false), 2000);
    } catch {
      /* ignore */
    }
  };

  const resetForm = () => {
    setName("");
    setSymbol("");
    setDescription("");
    setImageFile(null);
    setImagePreview(null);
    setWebsite("");
    setTwitter("");
    setTelegram("");
    setVanityCategory("");
    setQuoteSymbol("SOL");
    setMinDepositSol("");
    setMaxDepositSol("");
    setResult(null);
    setError(null);
    setStage("idle");
  };

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col pb-20 sm:pb-0">
      <Navbar />
      <main className="flex-1 w-full pb-24">
        <PageTransition>
          <div className="mx-auto w-full max-w-lg px-4 sm:px-6 py-5 sm:py-8 space-y-5">
            {/* Top bar */}
            <div className="flex items-center justify-between">
              <Link
                href="/token"
                className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-white/50 hover:text-gray-900 dark:hover:text-white transition"
              >
                <ArrowLeft size={16} /> Launch styles
              </Link>
              <div className="flex items-center gap-2">
              <Link
                href="/fair/launches"
                className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full border border-green-500/30 bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-500/20 transition"
              >
                Browse live launches →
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
            </div>

            {/* Hero */}
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-600 dark:text-green-400 bg-green-500/10 border border-green-500/20 rounded-full px-2.5 py-0.5">
                <ShieldCheck size={13} /> Free to launch · Zero snipers
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Fair</h1>
              <p className="text-sm text-gray-500 dark:text-white/50 leading-relaxed">
                {FAIR_WINDOW_MINUTES}-minute uniform-price fair launch. Every buyer gets the exact same price, Raydium LP locks automatically, and you get {FAIR_CREATOR_PCT}% of supply.
              </p>
            </div>

            {/* Preset economics strip */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Clock size={11} /> Window
                </p>
                <p className="text-sm font-bold font-mono mt-0.5">{FAIR_WINDOW_MINUTES} min</p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">Same price</p>
              </div>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Users size={11} /> Split
                </p>
                <p className="text-sm font-bold font-mono mt-0.5">
                  {FAIR_POOL_PCT}/{FAIR_LP_PCT}/{FAIR_CREATOR_PCT}
                </p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">Buyers / LP / You</p>
              </div>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Gift size={11} /> Cost
                </p>
                <p className="text-sm font-bold font-mono mt-0.5 text-green-600 dark:text-green-400">Free</p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">sol.new pays</p>
              </div>
            </div>

            {/* Done state */}
            {stage === "done" && result ? (
              <div className="rounded-2xl border border-green-500/30 bg-green-500/5 p-5 space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-green-500 text-white flex items-center justify-center shrink-0">
                    <Check size={18} />
                  </div>
                  <div>
                    <h2 className="font-bold text-base">Fair launch is live!</h2>
                    <p className="text-xs text-gray-500 dark:text-white/50">
                      Deposits are open for {FAIR_WINDOW_MINUTES} minutes on {result.network}.{" "}
                      {result.creatorClaimed
                        ? "Your 1% (10M tokens) is already in your wallet."
                        : "Claim your 1% (10M tokens) on the pool page."}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-black/40 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wide text-gray-400">Token Mint</p>
                    <p className="text-xs font-mono truncate">{result.mint}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyMint(result.mint)}
                    className="p-2 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer shrink-0"
                    title="Copy mint address"
                  >
                    {copiedMint ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <Link
                    href={"/fair/" + result.mint}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 bg-green-600 hover:bg-green-500 text-white font-semibold text-sm rounded-xl py-3 px-4 transition"
                  >
                    <Sparkles size={15} /> Open Fair Pool
                  </Link>
                  <Link
                    href={explorerUrl(result.mint)}
                    className="inline-flex items-center justify-center gap-1.5 border border-black/15 dark:border-white/15 hover:border-green-500/50 font-semibold text-sm rounded-xl py-3 px-4 transition"
                  >
                    Explorer <ExternalLink size={14} />
                  </Link>
                </div>

                <button
                  type="button"
                  onClick={resetForm}
                  className="w-full text-xs text-gray-500 dark:text-white/40 hover:text-gray-900 dark:hover:text-white transition cursor-pointer py-1"
                >
                  Launch another Fair token
                </button>
              </div>
            ) : (
              <form onSubmit={handleLaunch} className="space-y-4">
                {/* Wallet bar */}
                {!publicKey ? (
                  <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-4 space-y-2.5">
                    <p className="text-xs text-gray-500 dark:text-white/50">
                      Connect your wallet to receive your {FAIR_CREATOR_PCT}% creator supply (10M tokens). No SOL needed — sol.new pays all launch fees.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => connect()}
                        className="flex-1 bg-green-600 hover:bg-green-500 text-white text-xs font-semibold rounded-xl py-2.5 transition cursor-pointer"
                      >
                        Passkey wallet
                      </button>
                      <button
                        type="button"
                        onClick={() => connectExternal()}
                        className="flex-1 border border-black/15 dark:border-white/15 hover:border-green-500/50 text-xs font-semibold rounded-xl py-2.5 transition cursor-pointer"
                      >
                        External wallet
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-gray-500 dark:text-white/50">
                      1% creator supply →{" "}
                      <span className="font-mono text-gray-900 dark:text-white">
                        {publicKey.slice(0, 4)}…{publicKey.slice(-4)}
                      </span>
                    </span>
                    <span className="font-mono text-green-600 dark:text-green-400">0 SOL fee</span>
                  </div>
                )}

                {/* Logo + Name + Symbol */}
                <div className="flex items-start gap-3.5">
                  <ImageDropZone onImage={acceptImage}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-20 h-20 rounded-2xl border-2 border-dashed border-black/15 dark:border-white/15 hover:border-green-500/60 bg-black/[0.02] dark:bg-white/[0.03] flex flex-col items-center justify-center overflow-hidden shrink-0 transition cursor-pointer disabled:opacity-50"
                      title="Upload, drop, or paste token logo"
                    >
                      {imagePreview ? (
                        <img src={imagePreview} alt="Logo preview" className="w-full h-full object-cover" />
                      ) : (
                        <>
                          <ImageIcon size={20} className="text-gray-400 dark:text-white/40" />
                          <span className="text-[10px] text-gray-400 dark:text-white/40 mt-1">Logo</span>
                        </>
                      )}
                    </button>
                  </ImageDropZone>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) acceptImage(f);
                    }}
                  />

                  <div className="flex-1 space-y-2.5 min-w-0">
                    <input
                      type="text"
                      required
                      maxLength={32}
                      disabled={busy}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Token name (e.g. Fair Coin)"
                      className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-green-500 disabled:opacity-50"
                    />
                    <input
                      type="text"
                      required
                      maxLength={10}
                      disabled={busy}
                      value={symbol}
                      onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      placeholder="TICKER"
                      className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase focus:outline-none focus:border-green-500 disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Description */}
                <textarea
                  rows={3}
                  maxLength={280}
                  disabled={busy}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short description (optional)"
                  className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-green-500 resize-none disabled:opacity-50"
                />

                {/* Token address grind category picker */}
                {(vanityLoading || vanityCats.length > 0) && (
                  <div data-testid="fair-vanity-row" className="space-y-1.5">
                    <p className="text-xs font-medium text-gray-500 dark:text-white/50">Token address</p>
                    {vanityLoading && vanityCats.length === 0 ? (
                      <AddressSkeleton variant="chips" chips={12} label="Loading address styles" />
                    ) : (
                      <div
                        className="flex flex-wrap gap-1.5"
                        data-testid="fair-vanity-cats"
                        role="radiogroup"
                        aria-label="Token address style"
                      >
                        {[{ id: "", label: "Random", available: 0 }, ...vanityCats].map((c) => {
                          const on = vanityCategory === c.id;
                          return (
                            <button
                              key={c.id || "random"}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              disabled={busy}
                              data-testid={c.id ? "fair-vanity-cat" : "fair-vanity-random"}
                              onClick={() => setVanityCategory(c.id)}
                              className={
                                "rounded-full border px-3 py-1.5 text-xs font-semibold font-mono transition cursor-pointer disabled:opacity-50 " +
                                (on
                                  ? "border-green-500 bg-green-500/10 text-green-600 dark:text-green-400"
                                  : "border-black/10 dark:border-white/15 text-gray-700 dark:text-white/75 hover:border-green-500/50")
                              }
                            >
                              {c.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Social links */}
                <SocialLinksInput
                  fields={[
                    { key: "website", value: website, onChange: setWebsite },
                    { key: "twitter", value: twitter, onChange: setTwitter },
                    { key: "telegram", value: telegram, onChange: setTelegram },
                  ]}
                />

                {/* Raise currency: SOL or USDC */}
                <div className="space-y-1.5" data-testid="fair-quote-selector">
                  <p className="text-xs font-medium text-gray-500 dark:text-white/50">Raise currency: SOL or USDC</p>
                  <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Raise currency">
                    {(
                      [
                        { id: "SOL", label: "SOL", hint: "Deposits in SOL" },
                        { id: "USDC", label: "USDC", hint: "Deposits in USDC" },
                      ] as const
                    ).map((q) => {
                      const on = quoteSymbol === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          disabled={busy}
                          data-testid={"fair-quote-" + q.id.toLowerCase()}
                          onClick={() => setQuoteSymbol(q.id)}
                          className={
                            "rounded-xl border px-3 py-2 text-left transition cursor-pointer disabled:opacity-50 " +
                            (on
                              ? "border-green-500 bg-green-500/10 text-green-600 dark:text-green-400"
                              : "border-black/10 dark:border-white/15 text-gray-700 dark:text-white/75 hover:border-green-500/50")
                          }
                        >
                          <span className="block text-sm font-semibold font-mono">{q.label}</span>
                          <span className="block text-[10px] opacity-70">{q.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional wallet deposit limits */}
                <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowLimits((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-gray-700 dark:text-white/80 cursor-pointer"
                  >
                    <span>Optional per-wallet deposit limits</span>
                    <ChevronDown
                      size={15}
                      className={"transition-transform " + (showLimits ? "rotate-180" : "")}
                    />
                  </button>
                  {showLimits && (
                    <div className="px-4 pb-4 grid grid-cols-2 gap-3 border-t border-black/5 dark:border-white/5 pt-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] text-gray-500 dark:text-white/40">
                          {"Min " + quoteSymbol + " / wallet"}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={busy}
                          value={minDepositSol}
                          onChange={(e) => setMinDepositSol(e.target.value)}
                          placeholder="None"
                          className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-green-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-gray-500 dark:text-white/40">
                          {"Max " + quoteSymbol + " / wallet"}
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          disabled={busy}
                          value={maxDepositSol}
                          onChange={(e) => setMaxDepositSol(e.target.value)}
                          placeholder="Unlimited"
                          className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-green-500"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Progress indicator during launch */}
                {busy && (
                  <div className="rounded-2xl border border-green-500/25 bg-green-500/5 p-4 flex items-center gap-2.5 text-xs font-semibold text-green-700 dark:text-green-300">
                    <Spinner size={14} />
                    <span>{stepLabel || "Deploying your Fair launch…"}</span>
                  </div>
                )}

                {error && <p className="text-red-500 text-xs break-words">{error}</p>}

                {/* Submit */}
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="w-full bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold text-sm rounded-2xl py-3.5 transition cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {busy ? (
                    <>
                      <Spinner size={15} /> Launching Fair…
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={16} /> Launch Fair — Free
                    </>
                  )}
                </button>

                <p className="text-[11px] text-center text-gray-400 dark:text-white/40 leading-relaxed">
                  1B supply: 840M to buyers pro-rata · 150M + 95% raised {quoteSymbol} to Raydium LP · 10M (1%) to you · 5% fee on raised {quoteSymbol} · Free to launch.
                </p>
              </form>
            )}
          </div>
        </PageTransition>
      </main>
    </div>
  );
}
