"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Lock,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import { PageTransition } from "@/components/page-transition";
import { ImageDropZone } from "@/components/image-drop";
import { SocialLinksInput } from "@/components/social-links-input";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { uploadImage, uploadMetadata } from "@/lib/api";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { friendlyError } from "@/lib/friendly-errors";
import {
  executeFairLaunch,
  FAIR_ESTIMATED_RENT_SOL,
  FAIR_LP_PCT,
  FAIR_POOL_PCT,
  FAIR_WINDOW_MINUTES,
  type ExecuteFairLaunchResult,
} from "@/lib/fair-launch";

type LaunchStage = "idle" | "uploading" | "launching" | "done" | "error";

const LAUNCH_STEPS: { step: 1 | 2 | 3; title: string; subtitle: string }[] = [
  { step: 1, title: "Initialize Genesis V2 + Mint", subtitle: "Creates the 1B SPL token & Metaplex metadata" },
  { step: 2, title: "Configure LP & Fee Buckets", subtitle: "15% Raydium CPMM LP + 5% fee split" },
  { step: 3, title: "Open 69-Min Pool & Finalize", subtitle: "85% pro-rata pool + wallet limits + lock config" },
];

export default function FairLaunchPage() {
  const { publicKey, walletKind, balance, connect, connectExternal } = useWallet();
  const { network, rpc, explorerUrl, toggle } = useNetwork();

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");

  const [showLimits, setShowLimits] = useState(false);
  const [minDepositSol, setMinDepositSol] = useState("");
  const [maxDepositSol, setMaxDepositSol] = useState("");

  const [stage, setStage] = useState<LaunchStage>("idle");
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);
  const [stepLabel, setStepLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExecuteFairLaunchResult | null>(null);
  const [copiedMint, setCopiedMint] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const canSubmit =
    name.trim().length > 0 &&
    symbol.trim().length > 0 &&
    stage !== "uploading" &&
    stage !== "launching";

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    const minVal = minDepositSol.trim() ? parseFloat(minDepositSol) : null;
    const maxVal = maxDepositSol.trim() ? parseFloat(maxDepositSol) : null;
    if (minVal !== null && (!Number.isFinite(minVal) || minVal <= 0)) {
      setError("Minimum deposit must be greater than 0 SOL.");
      return;
    }
    if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal <= 0)) {
      setError("Maximum deposit must be greater than 0 SOL.");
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
      setStepLabel("Uploading token metadata…");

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

      let passkeyKeypair;
      if (walletKind !== "external") {
        const kp = await getPasskeyKeypair();
        passkeyKeypair = kp.keypair;
      }

      setStage("launching");
      setActiveStep(1);

      const res = await executeFairLaunch({
        rpc,
        walletKind: walletKind === "external" ? "external" : "passkey",
        passkeyKeypair,
        externalPublicKey: walletKind === "external" ? activePubkey : undefined,
        params: {
          name: name.trim(),
          symbol: symbol.trim().toUpperCase(),
          uri: meta.uri,
          minDepositSol: minVal,
          maxDepositSol: maxVal,
        },
        onStep: (step, label) => {
          setActiveStep(step);
          setStepLabel(label);
        },
      });

      setResult(res);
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
    setMinDepositSol("");
    setMaxDepositSol("");
    setResult(null);
    setError(null);
    setStage("idle");
    setActiveStep(1);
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

            {/* Hero */}
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-600 dark:text-green-400 bg-green-500/10 border border-green-500/20 rounded-full px-2.5 py-0.5">
                <ShieldCheck size={13} /> Metaplex Genesis V2
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Fair</h1>
              <p className="text-sm text-gray-500 dark:text-white/50 leading-relaxed">
                {FAIR_WINDOW_MINUTES}-minute uniform-price fair launch. Zero snipers — every depositor gets the exact same clearing price, then Raydium LP locks automatically.
              </p>
            </div>

            {/* Preset economics strip */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Clock size={11} /> Window
                </p>
                <p className="text-sm font-bold font-mono mt-0.5">{FAIR_WINDOW_MINUTES} min</p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">Uniform price</p>
              </div>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Users size={11} /> Split
                </p>
                <p className="text-sm font-bold font-mono mt-0.5">{FAIR_POOL_PCT}/{FAIR_LP_PCT}</p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">Buyers / LP</p>
              </div>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Lock size={11} /> Supply
                </p>
                <p className="text-sm font-bold font-mono mt-0.5">1B</p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">~{FAIR_ESTIMATED_RENT_SOL} SOL rent</p>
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
                      Deposits are open for the next {FAIR_WINDOW_MINUTES} minutes on {network}.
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
                    href={"/genesis/" + result.mint}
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
                      Connect a wallet to deploy (~{FAIR_ESTIMATED_RENT_SOL} SOL for rent on {network}).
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
                      Signing with{" "}
                      <span className="font-mono text-gray-900 dark:text-white">
                        {publicKey.slice(0, 4)}…{publicKey.slice(-4)}
                      </span>{" "}
                      ({walletKind === "external" ? "external" : "passkey"})
                    </span>
                    {typeof balance === "number" && (
                      <span className="font-mono text-gray-600 dark:text-white/70">
                        {balance.toFixed(3)} SOL
                      </span>
                    )}
                  </div>
                )}

                {/* Logo + Name + Symbol */}
                <div className="flex items-start gap-3.5">
                  <ImageDropZone onImage={acceptImage}>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-20 h-20 rounded-2xl border-2 border-dashed border-black/15 dark:border-white/15 hover:border-green-500/60 bg-black/[0.02] dark:bg-white/[0.03] flex flex-col items-center justify-center overflow-hidden shrink-0 transition cursor-pointer"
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
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Token name (e.g. Fair Coin)"
                      className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-green-500"
                    />
                    <input
                      type="text"
                      required
                      maxLength={10}
                      value={symbol}
                      onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      placeholder="TICKER"
                      className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase focus:outline-none focus:border-green-500"
                    />
                  </div>
                </div>

                {/* Description */}
                <textarea
                  rows={3}
                  maxLength={280}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short description (optional)"
                  className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-green-500 resize-none"
                />

                {/* Social links */}
                <SocialLinksInput
                  fields={[
                    { key: "website", value: website, onChange: setWebsite },
                    { key: "twitter", value: twitter, onChange: setTwitter },
                    { key: "telegram", value: telegram, onChange: setTelegram },
                  ]}
                />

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
                          Min SOL / wallet
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={minDepositSol}
                          onChange={(e) => setMinDepositSol(e.target.value)}
                          placeholder="None"
                          className="w-full bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-green-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] text-gray-500 dark:text-white/40">
                          Max SOL / wallet
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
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
                {(stage === "uploading" || stage === "launching") && (
                  <div className="rounded-2xl border border-green-500/25 bg-green-500/5 p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-green-700 dark:text-green-300">
                      <Spinner size={14} />
                      <span>{stepLabel || "Preparing launch…"}</span>
                    </div>
                    {stage === "launching" && (
                      <div className="space-y-1.5 pt-1">
                        {LAUNCH_STEPS.map((s) => {
                          const done = activeStep > s.step;
                          const current = activeStep === s.step;
                          return (
                            <div key={s.step} className="flex items-center gap-2.5 text-xs">
                              <span
                                className={
                                  "w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 " +
                                  (done
                                    ? "bg-green-500 text-white"
                                    : current
                                      ? "bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/50"
                                      : "bg-black/5 dark:bg-white/10 text-gray-400")
                                }
                              >
                                {done ? <Check size={11} /> : s.step}
                              </span>
                              <div className="min-w-0">
                                <p className={current ? "font-semibold text-gray-900 dark:text-white" : "text-gray-500 dark:text-white/50"}>
                                  {s.title}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {error && <p className="text-red-500 text-xs break-words">{error}</p>}

                {/* Submit */}
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="w-full bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold text-sm rounded-2xl py-3.5 transition cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {stage === "uploading" || stage === "launching" ? (
                    <>
                      <Spinner size={15} /> Launching (3 compact txs)…
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={16} /> Launch Fair ({FAIR_WINDOW_MINUTES} min)
                    </>
                  )}
                </button>

                <p className="text-[11px] text-center text-gray-400 dark:text-white/40 leading-relaxed">
                  850M tokens to buyers pro-rata · 150M tokens + 95% raised SOL to Raydium CPMM LP · 5% fee on raised SOL · 3 signatures required.
                </p>
              </form>
            )}
          </div>
        </PageTransition>
      </main>
    </div>
  );
}
