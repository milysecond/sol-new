"use client";
import { useMemeHandoffPrefill } from "@/lib/use-meme-handoff";
import { LaunchBotCheckBox, useLaunchBotCheck } from "@/components/launch-bot-check";
import { clearMemeHandoff } from "@/lib/meme-handoff";

import { SocialLinksInput } from "@/components/social-links-input";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Copy, ExternalLink, ImagePlus, Plus, Sparkles } from "lucide-react";
import { Connection, Transaction } from "@solana/web3.js";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { AnimatedIcon } from "@/components/animated-icon";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { ImageDropZone } from "@/components/image-drop";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { broadcastSignedTx, cosignAndBroadcastTx } from "@/lib/broadcast-tx";
import { verifyCreateTx } from "@/lib/verify-tx";
import {
  FLAT_SELF_FUNDED_RENT_LAMPORTS,
  computeShortfall,
  flatSelfFundedRequired,
  insufficientSolMessage,
  parseSelfFundedReason,
  rentSolLabel,
  selfFundedBannerCopy,
  type SelfFundedReason,
} from "@/lib/self-funded-launch";
import { isV1TransactionBytes, signV1Transaction } from "@/lib/solana-v1-tx";
import { friendlyError } from "@/lib/friendly-errors";
import { jupiterBuyUrl, sendTokenHref } from "@/lib/manage-token/links";
import {
  DEFAULT_DECIMALS,
  DEFAULT_SUPPLY,
  NAME_MAX_BYTES,
  SYMBOL_MAX_BYTES,
  formatSupply,
  maxSupply,
  normalizeSupply,
  rawSupply,
} from "@/lib/create-token/token";
import { btnPrimary, btnSecondary, btnUtility } from "@/lib/ui-buttons";
import { IMAGE_TYPES, uploadTokenImage } from "@/lib/create-token/image";
import { LaunchTypeChoice } from "@/components/launch-type-choice";
import { AddressSkeleton } from "@/components/address-skeleton";
import {
  FLAT_LAUNCH_FEE_USD,
  flatLaunchFeeInsufficientMessage,
  flatLaunchFeeLamports,
  flatLaunchFeeRequiredBalance,
  formatFeeSol,
} from "@/lib/flat-launch-fee";
import { FAIR_LAUNCH_FEE_FALLBACK_SOL_USD } from "@/lib/fair-launch-fee";

/** "1,000,000,000" → "1B", "2,500,000" → "2.5M" (display only). */
function shortSupply(s: string): string {
  const n = normalizeSupply(s);
  if (n === null) return "?";
  for (const [zeros, suffix] of [[12, "T"], [9, "B"], [6, "M"], [3, "K"]] as const) {
    if (n.length > zeros) {
      const head = n.slice(0, n.length - zeros);
      const frac = n.slice(n.length - zeros, n.length - zeros + 1);
      return `${head}${frac !== "0" ? `.${frac}` : ""}${suffix}`;
    }
  }
  return formatSupply(n);
}


/** Address with its vanity tag highlighted (prefix at the start or suffix at the end). */


type Status = "idle" | "uploading" | "auth" | "building" | "signing" | "sending" | "confirming" | "done" | "error";

const STATUS_LABEL: Record<Status, string> = {
  idle: "Create token",
  uploading: "Uploading image…",
  auth: "Confirm with Face ID…",
  building: "Preparing token…",
  signing: "Approve in your wallet…",
  sending: "Sending…",
  confirming: "Confirming on Solana…",
  done: "Created",
  error: "Create token",
};

type Done = { mint: string; signature: string; metadataUri: string; owner: string; symbol: string };

const input =
  "w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-[16px] sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-white/30 focus:outline-none focus:border-orange-400/60 focus:ring-1 focus:ring-orange-400/30 transition disabled:opacity-50";
const label = "block text-xs font-semibold text-gray-600 dark:text-white/60 mb-1.5";

function Toggle({
  checked,
  onChange,
  title,
  desc,
  disabled,
  testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  desc: string;
  disabled?: boolean;
  testId: string;
}) {
  return (
    <label className="flex items-start gap-3 py-3 cursor-pointer select-none">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-gray-500 dark:text-white/45 mt-0.5">{desc}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        data-testid={testId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
          checked ? "bg-orange-500" : "bg-black/15 dark:bg-white/15"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-5" : ""
          }`}
        />
      </button>
    </label>
  );
}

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

export function FlatCreatePage() {
  const botCheck = useLaunchBotCheck("flat_launch");
  const { publicKey, walletLabel, walletKind, connect, connectExternal, loading: walletLoading, refreshBalance } = useWallet();
  const { network, rpc, rotateMainnetRpc } = useNetwork();

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [supply, setSupply] = useState(formatSupply(DEFAULT_SUPPLY));
  const [decimals, setDecimals] = useState(DEFAULT_DECIMALS);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [vanityCats, setVanityCats] = useState<{ id: string; label: string; kind: "prefix" | "suffix"; available: number }[]>([]);
  const [vanityCategory, setVanityCategory] = useState("");
  const [vanityLoading, setVanityLoading] = useState(true);
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [discord, setDiscord] = useState("");
  const [revokeMint, setRevokeMint] = useState(false);
  const [revokeFreeze, setRevokeFreeze] = useState(true);
  const [lockMetadata, setLockMetadata] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [feeQuote, setFeeQuote] = useState<{ lamports: number } | null>(null);
  const [walletLamports, setWalletLamports] = useState<number | null>(null);
  // Flat is never free: always self-funded (creator pays network rent + the $1 fee).
  const selfFunded = true;
  const [selfFundedReason, setSelfFundedReason] = useState<SelfFundedReason | null>("flat");
  const [estimatedRentLamports, setEstimatedRentLamports] = useState(FLAT_SELF_FUNDED_RENT_LAMPORTS);

  // $1 Flat launch fee quote (live SOL/USD) + sponsor funding status + creator balance.
  useEffect(() => {
    let alive = true;
    const q = publicKey ? "?owner=" + encodeURIComponent(publicKey) : "";
    const load = () =>
    fetch("/api/create/status" + q, { cache: "no-store" })
      .then(
        (r) =>
          r.json() as Promise<{
            ok?: boolean;
            selfFundedReason?: SelfFundedReason | null;
            lamports?: number;
            balanceLamports?: number;
            selfFunded?: boolean;
            estimatedRentLamports?: number;
          }>,
      )
      .then((d) => {
        if (!alive || !d.ok) return;
        if (typeof d.lamports === "number") setFeeQuote({ lamports: d.lamports });
        setWalletLamports(typeof d.balanceLamports === "number" ? d.balanceLamports : null);
        setSelfFundedReason(parseSelfFundedReason(d.selfFundedReason) ?? "flat");
        if (typeof d.estimatedRentLamports === "number") setEstimatedRentLamports(d.estimatedRentLamports);
      })
      .catch(() => {
        /* fall back to the conservative quote below */
      });
    void load();
    // Keep the daily counter fresh while the page is open.
    const poll = setInterval(() => void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [publicKey, done]);

  useEffect(() => () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
  }, [imagePreview]);

  const acceptImage = useCallback((file: File) => {
    if (!IMAGE_TYPES.includes(file.type)) {
      setError("Use a PNG, JPG, GIF or WebP image");
      return;
    }
    setError(null);
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  }, []);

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

  const busy = status !== "idle" && status !== "error" && status !== "done";
  const nameBytes = new TextEncoder().encode(name.trim()).length;
  const symbolBytes = new TextEncoder().encode(symbol.trim()).length;
  const supplyOk = useMemo(() => rawSupply(supply, decimals) !== null, [supply, decimals]);
  const canSubmit =
    !busy && nameBytes > 0 && nameBytes <= NAME_MAX_BYTES && symbolBytes > 0 && symbolBytes <= SYMBOL_MAX_BYTES && supplyOk && !!imageFile;

  useEffect(() => {
    let alive = true;
    fetch("/api/create/vanity", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok?: boolean; categories?: { id: string; label: string; kind: "prefix" | "suffix"; available: number }[] }>)
      .then((j) => {
        if (alive && j.ok && j.categories) setVanityCats(j.categories);
      })
      .catch(() => {
        /* styles just stay hidden; Random is used */
      })
      .finally(() => {
        if (alive) setVanityLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const reset = () => {
    setName("");
    setSymbol("");
    setDescription("");
    setImageFile(null);
    setImagePreview(null);
    setSupply(formatSupply(DEFAULT_SUPPLY));
    setDecimals(DEFAULT_DECIMALS);
    setWebsite("");
    setTwitter("");
    setTelegram("");
    setDiscord("");
    setRevokeMint(false);
    setRevokeFreeze(true);
    setLockMetadata(false);
    setVanityCategory("");
    setDone(null);
    setError(null);
    setStatus("idle");
  };

  const handleCreate = async () => {
    if (!publicKey || !imageFile || !canSubmit) return;
    if (network !== "mainnet") {
      setError("Switch to mainnet to create a token.");
      setStatus("error");
      return;
    }
    setError(null);
    try {
      // Face ID first, so the sponsored tx is signed right after it is built.
      let passkey: import("@solana/web3.js").Keypair | null = null;
      if (walletKind !== "external") {
        setStatus("auth");
        const { keypair } = await getPasskeyKeypair(publicKey);
        if (keypair.publicKey.toBase58() !== publicKey) {
          throw new Error(`That passkey belongs to a different wallet. Pick the passkey for ${walletLabel || publicKey}.`);
        }
        passkey = keypair;
      }

      setStatus("uploading");
      const upJson = await uploadTokenImage(imageFile);

      setStatus("building");
      const botFields = await botCheck.getBotCheck();
      const res = await fetch("/api/create/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...botFields,
          owner: publicKey,
          signFirst: !passkey,
          name,
          symbol,
          description,
          imageUrl: upJson.url,
          imageContentType: upJson.contentType,
          supply: normalizeSupply(supply),
          decimals,
          website,
          twitter,
          telegram,
          discord,
          revokeMint,
          revokeFreeze,
          lockMetadata,
          vanityCategory: vanityCategory || undefined,
        }),
      });
      const built = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        transaction?: string;
        txVersion?: "v1" | "legacy";
        cosignToken?: string;
        mint?: string;
        signature?: string;
        metadataUri?: string;
        feeLamports?: number;
        blockhash?: string;
        lastValidBlockHeight?: number;
        selfFunded?: boolean;
        estimatedRentLamports?: number;
      };
      const builtReason = (built as { selfFundedReason?: SelfFundedReason | null }).selfFundedReason ?? null;
      if (built.selfFunded === true) {
        if (builtReason) setSelfFundedReason(builtReason);
        if (typeof built.estimatedRentLamports === "number") setEstimatedRentLamports(built.estimatedRentLamports);
      }
      if (!res.ok || !built.ok || !built.transaction || !built.mint) throw new Error(built.error || "Could not prepare token");
      // Flat is never sponsored: always verify the built tx as self-funded.
      const isSelfFunded = true;
      if (isSelfFunded && !selfFunded && passkey) {
        const rent = rentSolLabel(built.estimatedRentLamports ?? estimatedRentLamports);
        throw new Error(
          builtReason === "daily_limit"
            ? `Today's free launches are used up — you'll pay ${rent} network rent + ${FLAT_LAUNCH_FEE_USD} launch fee directly. Tap Create again to confirm.`
            : `Free launch treasury just ran low — you'll pay ${rent} network rent + ${FLAT_LAUNCH_FEE_USD} launch fee directly. Tap Create again to confirm.`,
        );
      }

      const verifyExpect = {
        user: publicKey,
        mint: built.mint,
        decimals: Number(decimals),
        rawSupply: rawSupply(supply, Number(decimals)) ?? undefined,
        revokeMint,
        revokeFreeze,
        lockMetadata,
        feeLamports: typeof built.feeLamports === "number" ? built.feeLamports : undefined,
        quotedFeeLamports: feeQuote?.lamports ?? null,
        selfFunded: isSelfFunded,
      };

      const rawBytes = Uint8Array.from(Buffer.from(built.transaction, "base64"));
      const isV1 = built.txVersion === "v1" || isV1TransactionBytes(rawBytes);

      let signature: string;
      if (isV1 && passkey) {
        // Never sign a server-built Solana v1 tx we have not checked against what the user asked for.
        verifyCreateTx(rawBytes, verifyExpect);
        const signedV1 = signV1Transaction(rawBytes, passkey);
        setStatus("sending");
        signature = built.cosignToken
          ? await cosignAndBroadcastTx(signedV1, built.cosignToken)
          : await broadcastSignedTx(signedV1, { rpc, rotateMainnetRpc, skipPreflight: false });
      } else {
        const tx = Transaction.from(rawBytes);
        // Never sign a server-built tx we have not checked against what the user asked for.
        verifyCreateTx(tx, verifyExpect);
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
        signature =
          !passkey && built.cosignToken
            ? await cosignAndBroadcastTx(signed, built.cosignToken)
            : await broadcastSignedTx(
                signed.serialize({ requireAllSignatures: true, verifySignatures: false }),
                { rpc, rotateMainnetRpc, skipPreflight: false },
              );
      }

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

      void fetch("/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet: publicKey,
          name: name.trim(),
          symbol: symbol.trim().toUpperCase(),
          supply: normalizeSupply(supply),
          description,
          imageUrl: upJson.url,
          metadataUri: built.metadataUri,
          mintAddress: built.mint,
          network: "mainnet",
          launchType: "flat",
        }),
      }).catch(() => {});

      setDone({
        mint: built.mint,
        signature,
        metadataUri: built.metadataUri || "",
        owner: publicKey,
        symbol: symbol.trim().toUpperCase(),
      });
      setStatus("done");
      clearMemeHandoff();
      void refreshBalance();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/cancel|notallowed|denied|reject/i.test(msg) ? "Cancelled. Nothing was created." : friendlyError(e, msg));
      setStatus("error");
    }
  };

  if (done) {
    return (
      <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <main className="flex-1 w-full max-w-md mx-auto px-4 pt-6 sm:pt-10 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-12">
          <PageTransition>
            <div className="space-y-5" data-testid="create-success">
              <div className="text-center space-y-2">
                <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/15 flex items-center justify-center">
                  <Check className="text-emerald-500" size={28} />
                </div>
                <h1 className="text-2xl font-bold tracking-tight">${done.symbol} is live</h1>
                <p className="text-sm text-gray-500 dark:text-white/50">The full supply is in your wallet.</p>
              </div>
              <div className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-2">
                <p className="text-xs font-semibold text-gray-500 dark:text-white/50">Mint address</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 break-all text-sm font-mono">{done.mint}</code>
                  <CopyButton value={done.mint} />
                </div>
              </div>
              <div className="grid gap-2 text-sm">
                {[
                  { href: `https://solscan.io/token/${done.mint}`, label: "Token on Solscan" },
                  { href: `https://solscan.io/tx/${done.signature}`, label: "Transaction on Solscan" },
                  ...(done.metadataUri ? [{ href: done.metadataUri, label: "Metadata on Irys" }] : []),
                ].map((l) => (
                  <a
                    key={l.href}
                    href={l.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between rounded-full border border-black/10 dark:border-white/15 px-5 min-h-[48px] touch-manipulation active:scale-[0.99] transition hover:border-orange-400/50"
                  >
                    {l.label}
                    <ExternalLink size={14} className="text-gray-400" />
                  </a>
                ))}
              </div>
              <Link
                href={`/pool?mint=${done.mint}`}
                className="rounded-full border border-orange-400/40 text-orange-600 dark:text-orange-300 font-semibold min-h-[48px] flex items-center justify-center text-sm touch-manipulation active:scale-[0.98] transition hover:bg-orange-500/10"
              >
                Create LP on Meteora
              </Link>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href={`/portfolio/${done.owner}`}
                  className={`${btnPrimary} text-sm`}
                >
                  View in Portfolio
                </Link>
                <button
                  type="button"
                  onClick={reset}
                  className={`${btnSecondary} min-h-[48px] text-sm`}
                >
                  <Plus size={15} /> Create another
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Link
                  href={`/manage/${done.mint}`}
                  data-testid="create-manage-link"
                  className={`${btnSecondary} min-h-[48px] px-2 text-sm`}
                >
                  Manage token
                </Link>
                <a
                  href={jupiterBuyUrl(done.mint)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="create-buy-jupiter"
                  className={`${btnSecondary} min-h-[48px] px-2 text-sm text-center leading-tight`}
                >
                  Buy on Jupiter
                </a>
                <Link
                  href={sendTokenHref(done.mint)}
                  data-testid="create-send"
                  className={`${btnSecondary} min-h-[48px] px-2 text-sm`}
                >
                  Send
                </Link>
              </div>
            </div>
          </PageTransition>
        </main>
      </div>
    );
  }

  const advancedSummary = [
    `${shortSupply(supply)} supply`,
    `${decimals} decimals`,
    revokeMint ? "Fixed supply" : "Mintable",
    lockMetadata ? "Locked" : "Mutable",
    revokeFreeze ? null : "Freezable",
    [website, twitter, telegram, discord].filter((x) => x.trim()).length
      ? `${[website, twitter, telegram, discord].filter((x) => x.trim()).length} socials`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const feeLamports = feeQuote?.lamports ?? flatLaunchFeeLamports(FAIR_LAUNCH_FEE_FALLBACK_SOL_USD);
  const feeSolLabel = "~" + formatFeeSol(feeLamports) + " SOL";
  const selfFundedShortfall =
    selfFunded && publicKey && walletLamports !== null
      ? computeShortfall(flatSelfFundedRequired(feeLamports, estimatedRentLamports), walletLamports)
      : null;
  const insufficientFee = selfFunded
    ? selfFundedShortfall !== null
    : Boolean(publicKey) && walletLamports !== null && walletLamports < flatLaunchFeeRequiredBalance(feeLamports);
  const idleLabel = "Create token — $" + FLAT_LAUNCH_FEE_USD;
  const primaryLabel = !publicKey
    ? walletLoading
      ? "Connecting…"
      : "Connect wallet to create"
    : status === "idle" || status === "error"
      ? idleLabel
      : STATUS_LABEL[status];
  const onPrimary = () => {
    if (!publicKey) void connect();
    else void handleCreate();
  };
  const primaryDisabled = publicKey ? !canSubmit : walletLoading;

  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-4 sm:pt-8 pb-[calc(10rem+env(safe-area-inset-bottom))] sm:pb-12">
        <PageTransition>
          <div className="space-y-4">
            <div className="text-center space-y-1">
              <AnimatedIcon icon={Sparkles} size={26} className="text-orange-500" />
              <h1 className="text-2xl font-bold tracking-tight">Create a token</h1>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-white/50">
                {selfFunded
                  ? `No bonding curve, no LP. ${FLAT_LAUNCH_FEE_USD} launch fee (${feeSolLabel}) + ${rentSolLabel(estimatedRentLamports)} network rent. `
                  : `No bonding curve, no LP. ${FLAT_LAUNCH_FEE_USD} launch fee (${feeSolLabel}); sol.new pays the network costs. `}
                <Link href="/manage" className={`${btnUtility} !min-h-[36px] ml-1 align-middle`} data-testid="create-manage-header">
                  Manage a token
                </Link>
              </p>
            </div>

            <LaunchTypeChoice active="flat" />


            {selfFunded && (
              <div
                data-testid="flat-self-funded-banner"
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300"
              >
                {selfFundedBannerCopy("flat", estimatedRentLamports, selfFundedReason)}
              </div>
            )}

            {fromMeme && (
              <div data-testid="from-meme-note" className="flex items-center gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-700 dark:text-violet-300">
                Your meme from sol.new/memes is loaded — just review and continue.
              </div>
            )}
            
            <div className="space-y-4">
            <div className="flex gap-3 items-start">
              <ImageDropZone onImage={acceptImage} enabled={!busy}>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                data-testid="image-picker"
                className="h-[5.75rem] w-[5.75rem] shrink-0 rounded-2xl border-2 border-dashed border-black/15 dark:border-white/15 flex flex-col items-center justify-center overflow-hidden bg-black/[0.03] dark:bg-white/[0.03] disabled:opacity-50"
              >
                {imagePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imagePreview} alt="Token logo preview" className="h-full w-full object-cover" />
                ) : (
                  <>
                    <ImagePlus size={22} className="text-gray-400" />
                    <span className="text-[11px] text-gray-400 mt-1">Logo</span>
                  </>
                )}
              </button>
              </ImageDropZone>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) acceptImage(f);
                  e.target.value = "";
                }}
              />
              <div className="flex-1 min-w-0 space-y-2">
                <div>
                  <label className={label} htmlFor="ct-name">Name</label>
                  <input id="ct-name" className={input} placeholder="My Token" value={name} maxLength={NAME_MAX_BYTES} onChange={(e) => setName(e.target.value)} disabled={busy} />
                </div>
                <div>
                  <label className={label} htmlFor="ct-symbol">Ticker</label>
                  <input
                    id="ct-symbol"
                    className={`${input} font-mono uppercase`}
                    placeholder="TICKER"
                    value={symbol}
                    maxLength={SYMBOL_MAX_BYTES}
                    autoCapitalize="characters"
                    onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/\s/g, ""))}
                    disabled={busy}
                  />
                </div>
              </div>
            </div>
            <div>
              <label className={label} htmlFor="ct-desc">Description <span className="font-normal text-gray-400">(optional)</span></label>
              <textarea id="ct-desc" rows={2} maxLength={1000} className={`${input} resize-none`} placeholder="What's it for?" value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
            </div>

            {(vanityLoading || vanityCats.length > 0) && (
              <div data-testid="vanity-row">
                <p className={`${label} mb-1.5`}>Token address</p>
                {vanityLoading && vanityCats.length === 0 ? (
                  <AddressSkeleton variant="chips" chips={23} label="Loading address styles" />
                ) : (
                <div className="flex flex-wrap gap-1.5" data-testid="vanity-cats" role="radiogroup" aria-label="Token address style">
                  {[{ id: "", label: "Random", available: 0 }, ...vanityCats].map((c) => {
                    const on = vanityCategory === c.id;
                    return (
                      <button
                        key={c.id || "random"}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={busy}
                        data-testid={c.id ? "vanity-cat" : "vanity-random"}
                        onClick={() => setVanityCategory(c.id)}
                        className={`rounded-full border px-3 py-1.5 text-xs font-semibold font-mono transition disabled:opacity-50 ${
                          on
                            ? "border-orange-500 bg-orange-500/10 text-orange-600 dark:text-orange-400"
                            : "border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60"
                        }`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-black/10 dark:border-white/10" data-testid="advanced">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full flex items-center gap-2 px-4 py-3 text-left"
                aria-expanded={showAdvanced}
                data-testid="advanced-toggle"
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium">Advanced options</span>
                  <span className="block text-[11px] text-gray-500 dark:text-white/45 truncate" data-testid="advanced-summary">{advancedSummary}</span>
                </span>
                <ChevronDown size={16} className={`shrink-0 text-gray-400 transition ${showAdvanced ? "rotate-180" : ""}`} />
              </button>
              {showAdvanced && (
              <div className="px-4 pb-4 space-y-4 border-t border-black/5 dark:border-white/5 pt-4">
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <div className="min-w-0">
                <label className={label} htmlFor="ct-supply">Total supply</label>
                <input
                  id="ct-supply"
                  inputMode="numeric"
                  className={`${input} font-mono`}
                  value={supply}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 20);
                    setSupply(digits ? formatSupply(digits) : "");
                  }}
                  disabled={busy}
                />
              </div>
              <div>
                <label className={label} htmlFor="ct-decimals">Decimals</label>
                <div className="flex gap-1.5">
                  <select
                    id="ct-decimals"
                    value={decimals}
                    onChange={(e) => setDecimals(Number(e.target.value))}
                    disabled={busy}
                    className={`${input} w-[4.5rem] px-3`}
                  >
                    {Array.from({ length: 10 }, (_, i) => (
                      <option key={i} value={i}>{i}</option>
                    ))}
                  </select>
                  {[6, 9].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDecimals(d)}
                      disabled={busy}
                      className={`rounded-xl px-3 text-sm font-semibold border transition ${
                        decimals === d
                          ? "border-orange-500 bg-orange-500/10 text-orange-600 dark:text-orange-400"
                          : "border-black/10 dark:border-white/10 text-gray-500"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {!supplyOk && (
              <p className="text-xs text-red-500 -mt-3">
                Enter a whole number from 1 to {formatSupply(maxSupply(decimals).toString())} for {decimals} decimals.
              </p>
            )}

            <SocialLinksInput
              disabled={busy}
              fields={[
                { key: "website", value: website, onChange: setWebsite, placeholder: "https://…" },
                { key: "twitter", value: twitter, onChange: setTwitter, placeholder: "@handle or https://x.com/…" },
                { key: "telegram", value: telegram, onChange: setTelegram, placeholder: "https://t.me/…" },
                { key: "discord", value: discord, onChange: setDiscord, placeholder: "https://discord.gg/…" },
              ]}
            />

            <div className="rounded-2xl border border-black/10 dark:border-white/10 px-4 divide-y divide-black/5 dark:divide-white/5">
              <Toggle testId="toggle-revoke-mint" checked={revokeMint} onChange={setRevokeMint} disabled={busy} title="Revoke mint authority" desc="Fixed supply forever. Off = you can mint more later." />
              <Toggle testId="toggle-revoke-freeze" checked={revokeFreeze} onChange={setRevokeFreeze} disabled={busy} title="Revoke freeze authority" desc="Nobody can freeze holders. Most DEXs require this." />
              <Toggle testId="toggle-lock-metadata" checked={lockMetadata} onChange={setLockMetadata} disabled={busy} title="Lock metadata" desc="Name, logo and links can never change. Off = you can edit them." />
            </div>
              </div>
              )}
            </div>

            </div>
            <p className="text-center text-[11px] text-gray-500 dark:text-white/45">
              {selfFunded
                ? `${FLAT_LAUNCH_FEE_USD} Flat launch fee (${feeSolLabel}) + ${rentSolLabel(estimatedRentLamports)} network rent, paid in the same transaction.`
                : `${FLAT_LAUNCH_FEE_USD} Flat launch fee (${feeSolLabel}), paid in the same transaction. sol.new pays the network costs.`}
            </p>
            {insufficientFee && (
              <p className="text-center text-xs text-amber-600 dark:text-amber-400" data-testid="flat-fee-insufficient">
                {selfFunded && selfFundedShortfall
                  ? insufficientSolMessage("flat", selfFundedShortfall)
                  : flatLaunchFeeInsufficientMessage(feeLamports, walletLamports ?? 0)}
              </p>
            )}

            {network !== "mainnet" && (
              <p className="text-xs text-amber-600 dark:text-amber-400">Token creation runs on Live (mainnet). Use the Test | Live switch in the header.</p>
            )}
            {error && (
              <div role="alert" className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 text-red-500 text-sm">{error}</div>
            )}
            {!publicKey && (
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
                data-testid="create-submit"
                className="w-full rounded-2xl bg-[#8D54FF] hover:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2"
              >
                {busy && <Spinner size={16} className="w-4 h-4" />}
                {primaryLabel}
              </button>
            </div>
          </div>
        </PageTransition>
      {botCheck.siteKey && (
        <div className="mx-auto w-full max-w-6xl px-4 pb-2">
          <LaunchBotCheckBox containerRef={botCheck.containerRef} siteKey={botCheck.siteKey} />
        </div>
      )}
      </main>

      <div
        data-testid="create-sticky"
        className="sm:hidden fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 px-3 pb-2 pt-2 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-black dark:via-black/95 pointer-events-none space-y-2"
      >
        {error && (
          <div role="alert" className="pointer-events-auto bg-red-500/15 backdrop-blur-md border border-red-500/30 rounded-xl px-3.5 py-2.5 text-red-600 dark:text-red-300 text-xs font-medium shadow-sm">
            {error}
          </div>
        )}
        <button
          type="button"
          onClick={onPrimary}
          disabled={primaryDisabled}
          className="pointer-events-auto w-full rounded-2xl bg-[#8D54FF] active:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2 shadow-lg shadow-[#8D54FF]/25"
        >
          {busy && <Spinner size={16} className="w-4 h-4" />}
          {primaryLabel}
        </button>
      </div>
    </div>
  );
}
