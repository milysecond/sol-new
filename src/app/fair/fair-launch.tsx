"use client";
import { useMemeHandoffPrefill } from "@/lib/use-meme-handoff";
import { LaunchBotCheckBox, useLaunchBotCheck } from "@/components/launch-bot-check";
import { clearMemeHandoff } from "@/lib/meme-handoff";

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
import { LaunchTypeChoice } from "@/components/launch-type-choice";
import { Spinner } from "@/components/spinner";
import { PageTransition } from "@/components/page-transition";
import { ImageDropZone } from "@/components/image-drop";
import { SocialLinksInput } from "@/components/social-links-input";
import { AddressSkeleton } from "@/components/address-skeleton";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { broadcastSignedTx } from "@/lib/broadcast-tx";
import {
  FAIR_LAUNCH_FEE_FALLBACK_SOL_USD,
  FAIR_LAUNCH_FEE_USD,
  fairLaunchFeeLamports,
  formatFeeSol,
} from "@/lib/fair-launch-fee";
import { uploadImage, uploadMetadata } from "@/lib/api";
import { friendlyError } from "@/lib/friendly-errors";
import {
  FAIR_CLAIM_WINDOW_DEFAULT_SECS,
  FAIR_CLAIM_WINDOW_MAX_SECS,
  FAIR_CLAIM_WINDOW_MIN_SECS,
  FAIR_CREATOR_PCT,
  FAIR_DEPOSIT_WINDOW_DEFAULT_MINUTES,
  FAIR_DEPOSIT_WINDOW_MAX_MINUTES,
  FAIR_DEPOSIT_WINDOW_MIN_MINUTES,
  FAIR_LP_PCT,
  FAIR_POOL_PCT,
  formatClaimWindowLabel,
  type FairQuoteSymbol,
} from "@/lib/fair-launch";

const DEPOSIT_PRESETS = [10, 30, 60, 69];
const CLAIM_PRESETS_HOURS = [1, 6, 24, 72, 168];

function SectionTitle({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="space-y-0.5">
      <h2 className="text-sm font-bold flex items-center gap-2">
        <span className="w-5 h-5 rounded-full bg-green-500/15 text-green-600 dark:text-green-400 text-[11px] font-mono flex items-center justify-center">
          {n}
        </span>
        {title}
      </h2>
      {hint && <p className="text-[11px] text-gray-500 dark:text-white/45 pl-7">{hint}</p>}
    </div>
  );
}

function PresetPills<T extends number>({
  values,
  current,
  label,
  onPick,
  disabled,
  testid,
}: {
  values: T[];
  current: number;
  label: (v: T) => string;
  onPick: (v: T) => void;
  disabled: boolean;
  testid: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {values.map((v) => {
        const on = current === v;
        return (
          <button
            key={v}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            data-testid={testid + "-" + v}
            onClick={() => onPick(v)}
            className={
              "rounded-full border px-3 py-1 text-[11px] font-semibold font-mono transition cursor-pointer disabled:opacity-50 " +
              (on
                ? "border-green-500 bg-green-500/10 text-green-600 dark:text-green-400"
                : "border-black/10 dark:border-white/15 text-gray-600 dark:text-white/70 hover:border-green-500/50")
            }
          >
            {label(v)}
          </button>
        );
      })}
    </div>
  );
}

type LaunchStage = "idle" | "uploading" | "paying" | "launching" | "done" | "error";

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
  depositWindowMins: number;
  claimWindowSecs: number;
}

export function FairLaunchPage() {
  const botCheck = useLaunchBotCheck("fair_launch");
  const { publicKey, connect, connectExternal, walletKind } = useWallet();
  const { network, explorerUrl, toggle, rpc, rotateMainnetRpc } = useNetwork();
  const [feeQuote, setFeeQuote] = useState<{ lamports: number; solUsd: number } | null>(null);
  const [walletLamports, setWalletLamports] = useState<number | null>(null);
  /** Paid $1 fee signature kept so a failed launch can be retried without paying twice. */
  const paidFeeRef = useRef<{ signature: string; creator: string; network: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/fair/launch?network=" + network, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok?: boolean; lamports?: number; solUsd?: number }>)
      .then((d) => {
        if (alive && d.ok && typeof d.lamports === "number") {
          setFeeQuote({ lamports: d.lamports, solUsd: d.solUsd ?? FAIR_LAUNCH_FEE_FALLBACK_SOL_USD });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [network]);

  useEffect(() => {
    let alive = true;
    setWalletLamports(null);
    if (!publicKey) return;
    fetch("/api/fair/launch?network=" + network + "&creator=" + encodeURIComponent(publicKey), { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok?: boolean; balanceLamports?: number }>)
      .then((d) => {
        if (alive && d.ok && typeof d.balanceLamports === "number") setWalletLamports(d.balanceLamports);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [publicKey, network]);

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
  const [depositMins, setDepositMins] = useState(FAIR_DEPOSIT_WINDOW_DEFAULT_MINUTES);
  const [claimHours, setClaimHours] = useState(Math.round(FAIR_CLAIM_WINDOW_DEFAULT_SECS / 3600));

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

  // Came from /memes: preload the finished meme + suggested name/ticker/description.
  const [fromMeme, setFromMeme] = useState(false);
  useMemeHandoffPrefill("token", (h) => {
    acceptImage(h.file);
    if (h.name) setName((n) => n || h.name);
    const sym = h.symbol || "";
    if (sym) setSymbol((s) => s || sym);
    if (h.description) setDescription((d) => d || h.description);
    setFromMeme(true);
  });

  const busy = stage === "uploading" || stage === "paying" || stage === "launching";
  const feeLamports = feeQuote?.lamports ?? fairLaunchFeeLamports(null);
  const feeLabel = "$" + FAIR_LAUNCH_FEE_USD + " (~" + formatFeeSol(feeLamports) + " SOL)";
  const insufficientFee =
    Boolean(publicKey) && walletLamports !== null && walletLamports < feeLamports + 10_000 && !paidFeeRef.current;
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

      // Bot check before the $1 fee is paid, so a failed check never costs the creator.
      const botFields = await botCheck.getBotCheck();

      // $1 Fair launch fee: creator pays SOL to the sol.new Fair fee treasury.
      let feeSignature =
        paidFeeRef.current && paidFeeRef.current.creator === activePubkey && paidFeeRef.current.network === network
          ? paidFeeRef.current.signature
          : null;
      if (!feeSignature) {
        setStage("paying");
        setStepLabel("Preparing the $1 launch fee payment…");
        const qRes = await fetch(
          "/api/fair/launch?network=" + network + "&creator=" + encodeURIComponent(activePubkey),
          { cache: "no-store" },
        );
        const q = (await qRes.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          lamports?: number;
          transaction?: string;
          sufficientBalance?: boolean;
          balanceLamports?: number;
        };
        if (!qRes.ok || !q.ok || !q.transaction || typeof q.lamports !== "number") {
          throw new Error(q.error || "Could not prepare the $1 fee payment.");
        }
        if (q.sufficientBalance === false) {
          throw new Error(
            "Not enough SOL for the $1 Fair launch fee. You need about " +
              formatFeeSol(q.lamports + 10_000) +
              " SOL, and your wallet has " +
              formatFeeSol(q.balanceLamports ?? 0) +
              " SOL.",
          );
        }
        const { Transaction } = await import("@solana/web3.js");
        const feeTx = Transaction.from(Buffer.from(q.transaction, "base64"));
        setStepLabel("Approve the $1 (~" + formatFeeSol(q.lamports) + " SOL) Fair launch fee in your wallet…");
        if (walletKind !== "external") {
          const { getPasskeyKeypair } = await import("@/lib/passkey-wallet");
          const { keypair } = await getPasskeyKeypair(activePubkey);
          if (keypair.publicKey.toBase58() !== activePubkey) {
            throw new Error("That passkey belongs to a different wallet.");
          }
          feeTx.partialSign(keypair);
        } else {
          const { signTransactionWithInjected } = await import("@/lib/external-wallet");
          const signed = await signTransactionWithInjected(feeTx);
          feeTx.signatures = signed.signatures;
        }
        setStepLabel("Confirming the $1 launch fee payment…");
        feeSignature = await broadcastSignedTx(feeTx, { rpc, rotateMainnetRpc, skipPreflight: false });
        const { Connection } = await import("@solana/web3.js");
        const conn = new Connection(rpc, "confirmed");
        const start = Date.now();
        let confirmed = false;
        while (Date.now() - start < 60_000) {
          const st = await conn.getSignatureStatuses([feeSignature]).catch(() => null);
          const v = st?.value?.[0];
          if (v?.err) throw new Error("The $1 fee payment failed on-chain. Nothing was launched.");
          if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) {
            confirmed = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
        if (!confirmed) {
          // Payment may still land; remember it so a retry does not pay twice.
          paidFeeRef.current = { signature: feeSignature, creator: activePubkey, network };
          throw new Error("The $1 fee payment is taking longer than usual to confirm. Tap launch again to retry.");
        }
        paidFeeRef.current = { signature: feeSignature, creator: activePubkey, network };
      }

      setStage("launching");
      setStepLabel("Deploying Fair pool (sol.new pays the on-chain rent)…");

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 120_000);
      let res: Response;
      try {
        res = await fetch("/api/fair/launch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            ...botFields,
            name: name.trim(),
            symbol: symbol.trim().toUpperCase(),
            uri: meta.uri,
            creatorWallet: activePubkey,
            feeSignature,
            minDepositSol: minVal,
            maxDepositSol: maxVal,
            network,
            quoteMint: quoteSymbol,
            vanityCategory: vanityCategory || undefined,
            depositWindowMins: depositMins,
            claimWindowSecs: claimHours * 3600,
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
        depositWindowSecs?: number;
        claimWindowSecs?: number;
      };

      if (!res.ok || !data.ok || !data.mint) {
        throw new Error(data.error || "Launch failed");
      }

      paidFeeRef.current = null;
      setResult({
        mint: data.mint,
        network: data.network || network,
        creatorClaimed: Boolean(data.creatorClaimed),
        signatures: data.signatures || [],
        depositWindowMins:
          typeof data.depositWindowSecs === "number" && data.depositWindowSecs > 0
            ? Math.round(data.depositWindowSecs / 60)
            : depositMins,
        claimWindowSecs:
          typeof data.claimWindowSecs === "number" && data.claimWindowSecs > 0
            ? data.claimWindowSecs
            : claimHours * 3600,
      });
      setStage("done");
      clearMemeHandoff();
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
    setDepositMins(FAIR_DEPOSIT_WINDOW_DEFAULT_MINUTES);
    setClaimHours(Math.round(FAIR_CLAIM_WINDOW_DEFAULT_SECS / 3600));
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

            <LaunchTypeChoice active="fair" />

            {fromMeme && (
              <div data-testid="from-meme-note" className="flex items-center gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-700 dark:text-violet-300">
                Your meme from sol.new/memes is loaded — just review and continue.
              </div>
            )}
            
            {/* Hero */}
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-600 dark:text-green-400 bg-green-500/10 border border-green-500/20 rounded-full px-2.5 py-0.5">
                <ShieldCheck size={13} /> $1 to launch · No snipers · Same price for everyone
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Launch a token, fairly</h1>
              <p className="text-sm text-gray-500 dark:text-white/50 leading-relaxed">
                Everyone who joins pays the same price, no matter when they deposit. You pick how long deposits stay open
                and how long buyers have to claim. Launching costs $1 (paid in SOL), sol.new pays the on-chain rent, and you get {FAIR_CREATOR_PCT}% of supply.
              </p>
            </div>

            {/* 3-step explainer */}
            <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2" data-testid="fair-how-it-works">
              {[
                { t: "Everyone deposits", d: "Buyers add SOL or USDC to one shared pool while deposits are open." },
                { t: "One clearing price", d: "When deposits close, the pool sets a single price and splits tokens pro-rata." },
                { t: "Claim & trade", d: "Buyers claim their tokens, and the token starts trading with locked liquidity." },
              ].map((s, i) => (
                <li
                  key={s.t}
                  className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3 flex sm:flex-col gap-2.5 sm:gap-1.5"
                >
                  <span className="w-6 h-6 shrink-0 rounded-full bg-green-600 text-white text-xs font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <div>
                    <p className="text-xs font-bold">{s.t}</p>
                    <p className="text-[11px] text-gray-500 dark:text-white/45 leading-snug mt-0.5">{s.d}</p>
                  </div>
                </li>
              ))}
            </ol>

            {/* Preset economics strip */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-3">
                <p className="text-[11px] text-gray-500 dark:text-white/40 flex items-center gap-1">
                  <Clock size={11} /> Deposits
                </p>
                <p className="text-sm font-bold font-mono mt-0.5">
                  {FAIR_DEPOSIT_WINDOW_MIN_MINUTES}–{FAIR_DEPOSIT_WINDOW_MAX_MINUTES} min
                </p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">You choose</p>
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
                <p className="text-sm font-bold font-mono mt-0.5 text-green-600 dark:text-green-400" data-testid="fair-cost">$1</p>
                <p className="text-[10px] text-gray-400 dark:text-white/40">~{formatFeeSol(feeLamports)} SOL</p>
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
                      Deposits are open for {result.depositWindowMins} minutes on {result.network}, then buyers have{" "}
                      {formatClaimWindowLabel(result.claimWindowSecs)} to claim.{" "}
                      {result.creatorClaimed
                        ? "Your 2.5% (25M tokens) is already in your wallet."
                        : "Claim your 2.5% (25M tokens) on the pool page."}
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
                      Connect your wallet to receive your {FAIR_CREATOR_PCT}% creator supply (25M tokens). No SOL needed — sol.new pays all launch fees.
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

                <section className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-3.5" data-testid="fair-section-token">
                <SectionTitle n={1} title="Token details" hint="Give your token a name, ticker and logo." />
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

                </section>

                <section className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-3.5" data-testid="fair-section-raise">
                <SectionTitle n={2} title="Currency & timing" hint="Choose what buyers pay with and how long each stage lasts." />
                {/* Raise currency: SOL or USDC */}
                <div className="space-y-1.5" data-testid="fair-quote-selector">
                  <p className="text-xs font-medium text-gray-500 dark:text-white/50">Buyers deposit in</p>
                  <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Raise currency">
                    {(
                      [
                        { id: "SOL", label: "SOL", hint: "Deposits in SOL" },
                        { id: "USDC", label: "USDC", hint: "Deposits in USDC (dollars)" },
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

                {/* Deposit window slider: 10–69 minutes */}
                <div className="space-y-2" data-testid="fair-deposit-window">
                  <div className="flex items-baseline justify-between gap-2">
                    <label htmlFor="fair-deposit-window" className="text-xs font-medium text-gray-700 dark:text-white/80">
                      Deposit window
                    </label>
                    <output
                      htmlFor="fair-deposit-window"
                      data-testid="fair-deposit-window-readout"
                      className="text-sm font-bold font-mono text-green-600 dark:text-green-400"
                    >
                      {depositMins} minutes
                    </output>
                  </div>
                  <input
                    id="fair-deposit-window"
                    type="range"
                    min={FAIR_DEPOSIT_WINDOW_MIN_MINUTES}
                    max={FAIR_DEPOSIT_WINDOW_MAX_MINUTES}
                    step={1}
                    value={depositMins}
                    disabled={busy}
                    onChange={(e) => setDepositMins(Number(e.target.value))}
                    aria-valuetext={depositMins + " minutes"}
                    className="w-full accent-green-500 h-2"
                  />
                  <div className="flex justify-between text-[10px] font-mono text-gray-400 dark:text-white/40">
                    <span>{FAIR_DEPOSIT_WINDOW_MIN_MINUTES} min</span>
                    <span>{FAIR_DEPOSIT_WINDOW_MAX_MINUTES} min</span>
                  </div>
                  <PresetPills
                    values={DEPOSIT_PRESETS}
                    current={depositMins}
                    label={(v) => v + "m"}
                    onPick={(v) => setDepositMins(v)}
                    disabled={busy}
                    testid="fair-deposit-preset"
                  />
                  <p className="text-[11px] text-gray-500 dark:text-white/45 leading-snug">
                    How long people can deposit. Shorter is faster; longer gives more people time to join.
                  </p>
                </div>

                {/* Claim window slider: 1 hour – 7 days */}
                <div className="space-y-2" data-testid="fair-claim-window">
                  <div className="flex items-baseline justify-between gap-2">
                    <label htmlFor="fair-claim-window" className="text-xs font-medium text-gray-700 dark:text-white/80">
                      Claim window
                    </label>
                    <output
                      htmlFor="fair-claim-window"
                      data-testid="fair-claim-window-readout"
                      className="text-sm font-bold font-mono text-green-600 dark:text-green-400"
                    >
                      {formatClaimWindowLabel(claimHours * 3600)}
                    </output>
                  </div>
                  <input
                    id="fair-claim-window"
                    type="range"
                    min={FAIR_CLAIM_WINDOW_MIN_SECS / 3600}
                    max={FAIR_CLAIM_WINDOW_MAX_SECS / 3600}
                    step={1}
                    value={claimHours}
                    disabled={busy}
                    onChange={(e) => setClaimHours(Number(e.target.value))}
                    aria-valuetext={formatClaimWindowLabel(claimHours * 3600)}
                    className="w-full accent-green-500 h-2"
                  />
                  <div className="flex justify-between text-[10px] font-mono text-gray-400 dark:text-white/40">
                    <span>1 hour</span>
                    <span>7 days</span>
                  </div>
                  <PresetPills
                    values={CLAIM_PRESETS_HOURS}
                    current={claimHours}
                    label={(v) => (v < 24 ? v + "h" : v / 24 + "d")}
                    onPick={(v) => setClaimHours(v)}
                    disabled={busy}
                    testid="fair-claim-preset"
                  />
                  <p className="text-[11px] text-gray-500 dark:text-white/45 leading-snug">
                    How long buyers have to collect their tokens after deposits close (default 7 days).
                  </p>
                </div>

                {/* Optional wallet deposit limits */}
                <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowLimits((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-gray-700 dark:text-white/80 cursor-pointer"
                  >
                    <span>Optional: limit how much each wallet can deposit</span>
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

                </section>

                <section className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-3.5" data-testid="fair-section-address">
                <SectionTitle n={3} title="Token address & links" hint="Optional: pick a custom address style and add your socials." />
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

                </section>

                {/* Live launch summary */}
                <div
                  className="rounded-2xl border border-green-500/25 bg-green-500/5 p-4 space-y-2"
                  data-testid="fair-launch-summary"
                >
                  <p className="text-xs font-bold text-green-700 dark:text-green-300">Your launch summary</p>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                    <dt className="text-gray-500 dark:text-white/50">Token</dt>
                    <dd className="text-right font-semibold truncate">
                      {name.trim() || "—"}
                      {symbol.trim() ? " ($" + symbol.trim() + ")" : ""}
                    </dd>
                    <dt className="text-gray-500 dark:text-white/50">Buyers deposit in</dt>
                    <dd className="text-right font-semibold font-mono">{quoteSymbol}</dd>
                    <dt className="text-gray-500 dark:text-white/50">Deposit window</dt>
                    <dd className="text-right font-semibold font-mono" data-testid="fair-summary-deposit">{depositMins} minutes</dd>
                    <dt className="text-gray-500 dark:text-white/50">Claim window</dt>
                    <dd className="text-right font-semibold font-mono" data-testid="fair-summary-claim">
                      {formatClaimWindowLabel(claimHours * 3600)}
                    </dd>
                    <dt className="text-gray-500 dark:text-white/50">Split</dt>
                    <dd className="text-right font-semibold font-mono">
                      {FAIR_POOL_PCT}% buyers · {FAIR_LP_PCT}% liquidity · {FAIR_CREATOR_PCT}% you
                    </dd>
                    <dt className="text-gray-500 dark:text-white/50">Cost to launch</dt>
                    <dd className="text-right font-semibold font-mono text-green-600 dark:text-green-400" data-testid="fair-summary-cost">{feeLabel}</dd>
                  </dl>
                </div>

                {/* Progress indicator during launch */}
                {busy && (
                  <div className="rounded-2xl border border-green-500/25 bg-green-500/5 p-4 flex items-center gap-2.5 text-xs font-semibold text-green-700 dark:text-green-300">
                    <Spinner size={14} />
                    <span>{stepLabel || "Deploying your Fair launch…"}</span>
                  </div>
                )}

                {insufficientFee && (
                  <p className="text-amber-600 dark:text-amber-400 text-xs" data-testid="fair-fee-insufficient">
                    Not enough SOL for the $1 Fair launch fee. You need about {formatFeeSol(feeLamports + 10_000)} SOL, and
                    your wallet has {formatFeeSol(walletLamports ?? 0)} SOL.
                  </p>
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
                      <ShieldCheck size={16} /> Launch Fair — {feeLabel}
                    </>
                  )}
                </button>

                <p className="text-[11px] text-center text-gray-400 dark:text-white/40 leading-relaxed">
                  1B total supply: 500M shared by buyers · 475M + 95% of raised {quoteSymbol} becomes locked trading liquidity · 25M
                  (2.5%) goes to you · 5% of raised {quoteSymbol} is the platform fee.
                </p>
              </form>
            )}
          </div>
        </PageTransition>
      {botCheck.siteKey && (
        <div className="mx-auto w-full max-w-6xl px-4 pb-2">
          <LaunchBotCheckBox containerRef={botCheck.containerRef} siteKey={botCheck.siteKey} />
        </div>
      )}
      </main>
    </div>
  );
}
