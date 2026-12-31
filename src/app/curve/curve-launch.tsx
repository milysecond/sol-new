"use client";
import { useMemeHandoffPrefill } from "@/lib/use-meme-handoff";
import { LaunchBotCheckBox, useLaunchBotCheck } from "@/components/launch-bot-check";
import { clearMemeHandoff } from "@/lib/meme-handoff";

import { SocialLinksInput } from "@/components/social-links-input";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink, ImagePlus, Plus, Share2, TrendingUp } from "lucide-react";
import { Connection, Transaction } from "@solana/web3.js";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { AnimatedIcon } from "@/components/animated-icon";
import { Spinner } from "@/components/spinner";
import { ImageDropZone } from "@/components/image-drop";
import { LaunchTypeChoice } from "@/components/launch-type-choice";
import { FreeLaunchCounter, parseFreeLaunchQuota, type FreeLaunchQuotaView } from "@/components/free-launch-counter";
import { VanityStylePicker, useVanityCategories } from "@/components/vanity-style-picker";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { broadcastSignedTx, cosignAndBroadcastTx } from "@/lib/broadcast-tx";
import { friendlyError } from "@/lib/friendly-errors";
import { analytics } from "@/lib/analytics";
import { jupiterBuyUrl } from "@/lib/manage-token/links";
import { shareOrCopy, tokenLaunchSharePayload } from "@/lib/share-copy";
import { IMAGE_TYPES, uploadTokenImage } from "@/lib/create-token/image";
import { NAME_MAX_BYTES, SYMBOL_MAX_BYTES } from "@/lib/create-token/token";
import {
  CURVE_SELF_FUNDED_RENT_LAMPORTS,
  computeShortfall,
  curveSelfFundedRequired,
  insufficientSolMessage,
  parseSelfFundedReason,
  rentSolLabel,
  type SelfFundedReason,
} from "@/lib/self-funded-launch";
import {
  CURVE_ANTI_SNIPER_DURATION_SEC,
  CURVE_ANTI_SNIPER_START_FEE_PCT,
  CURVE_CREATOR_VEST_CLIFF_DAYS,
  CURVE_GRADUATION_SOL,
  CURVE_MIGRATION_FEE_PCT,
  CURVE_SPONSOR_COST_SOL,
  CURVE_TRADING_FEE_PCT,
  DBC_PARTNER_CONFIG_MAINNET,
  verifyCurveTx,
} from "@/lib/curve-launch";
import { btnPrimary, btnSecondary, btnUtility } from "@/lib/ui-buttons";

type Status = "idle" | "auth" | "uploading" | "building" | "signing" | "sending" | "confirming" | "done" | "error";

const STATUS_LABEL: Record<Status, string> = {
  idle: "Launch on curve",
  auth: "Confirm with Face ID…",
  uploading: "Uploading image…",
  building: "Preparing launch…",
  signing: "Approve in your wallet…",
  sending: "Sending…",
  confirming: "Confirming on Solana…",
  done: "Launched",
  error: "Launch on curve",
};

type Done = { mint: string; pool: string; signature: string; name: string; symbol: string };

const input =
  "w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-[16px] sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-white/30 focus:outline-none focus:border-orange-400/60 focus:ring-1 focus:ring-orange-400/30 transition disabled:opacity-50";

function CopyButton({ value }: { value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      aria-label="Copy"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        });
      }}
      className={`${btnUtility} !px-3 shrink-0`}
    >
      {ok ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
    </button>
  );
}

export function CurveLaunchPage() {
  const { publicKey, walletLabel, walletKind, connect, connectExternal, loading: walletLoading, refreshBalance } = useWallet();
  const { network, rpc, rotateMainnetRpc } = useNetwork();

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const vanity = useVanityCategories();
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [shared, setShared] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [quota, setQuota] = useState<FreeLaunchQuotaView | null>(null);
  const [funding, setFunding] = useState<{
    selfFunded: boolean;
    selfFundedReason: SelfFundedReason | null;
    estimatedRentLamports: number;
    balanceLamports: number | null;
  }>({
    selfFunded: false,
    selfFundedReason: null,
    estimatedRentLamports: CURVE_SELF_FUNDED_RENT_LAMPORTS,
    balanceLamports: null,
  });

  useEffect(() => {
    let alive = true;
    const q = publicKey ? "?owner=" + encodeURIComponent(publicKey) : "";
    const load = () =>
    fetch("/api/curve/status" + q, { cache: "no-store" })
      .then(
        (r) =>
          r.json() as Promise<{
            ok?: boolean;
            selfFunded?: boolean;
            selfFundedReason?: SelfFundedReason | null;
            estimatedRentLamports?: number;
            balanceLamports?: number;
          }>,
      )
      .then((d) => {
        if (!alive || !d.ok) return;
        setQuota(parseFreeLaunchQuota(d as unknown as Record<string, unknown>));
        setFunding({
          selfFunded: d.selfFunded === true,
          selfFundedReason:
            parseSelfFundedReason(d.selfFundedReason),
          estimatedRentLamports:
            typeof d.estimatedRentLamports === "number" ? d.estimatedRentLamports : CURVE_SELF_FUNDED_RENT_LAMPORTS,
          balanceLamports: typeof d.balanceLamports === "number" ? d.balanceLamports : null,
        });
      })
      .catch(() => {
        /* keep default until build runs */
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
  const canSubmit =
    !busy && nameBytes > 0 && nameBytes <= NAME_MAX_BYTES && symbolBytes > 0 && symbolBytes <= SYMBOL_MAX_BYTES && !!imageFile;

  const reset = () => {
    setName("");
    setSymbol("");
    setDescription("");
    setImageFile(null);
    setImagePreview(null);
    setWebsite("");
    setTwitter("");
    setTelegram("");
    setDone(null);
    setError(null);
    setShared(null);
    setStatus("idle");
  };

  const botCheck = useLaunchBotCheck("curve_launch");

  const handleLaunch = async () => {
    if (!publicKey || !imageFile || !canSubmit) return;
    if (network !== "mainnet") {
      setError("Switch to mainnet to launch on a curve.");
      setStatus("error");
      return;
    }
    setError(null);
    const ticker = symbol.trim().toUpperCase();
    analytics.launchInitiated(ticker, "meteora-dbc");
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

      setStatus("uploading");
      const up = await uploadTokenImage(imageFile);

      setStatus("building");
      // Every Curve launch (sponsored or self-funded) carries a Turnstile bot check.
      let botFields: { turnstileToken?: string } = {};
      try {
        botFields = await botCheck.getBotCheck();
      } catch (e) {
        setStatus("idle");
        setError(e instanceof Error ? e.message : "The bot check couldn't run here. Open sol.new in your browser to launch.");
        return;
      }
      const res = await fetch("/api/curve/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...botFields,
          owner: publicKey,
          signFirst: !passkey,
          name,
          symbol: ticker,
          description,
          imageUrl: up.url,
          imageContentType: up.contentType,
          website,
          twitter,
          telegram,
          vanityCategory: vanity.category || undefined,
        }),
      });
      const built = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        transaction?: string;
        cosignToken?: string;
        mint?: string;
        pool?: string;
        metadataUri?: string;
        blockhash?: string;
        lastValidBlockHeight?: number;
        selfFunded?: boolean;
        estimatedRentLamports?: number;
      };
      botCheck.reset();
      const builtReason = (built as { selfFundedReason?: SelfFundedReason | null }).selfFundedReason ?? null;
      if (built.selfFunded === true) {
        setFunding((prev) => ({
          ...prev,
          selfFunded: true,
          selfFundedReason: builtReason ?? prev.selfFundedReason,
          estimatedRentLamports:
            typeof built.estimatedRentLamports === "number"
              ? built.estimatedRentLamports
              : prev.estimatedRentLamports,
        }));
      }
      if (!res.ok || !built.ok || !built.transaction || !built.mint || !built.pool) {
        throw new Error(built.error || "Could not prepare launch");
      }
      const isSelfFunded = built.selfFunded === true;
      if (isSelfFunded && !funding.selfFunded && passkey) {
        const rent = rentSolLabel(built.estimatedRentLamports ?? funding.estimatedRentLamports);
        throw new Error(
          builtReason === "daily_limit"
            ? `Today's free launches are used up — you'll pay ${rent} network rent directly. Tap Launch again to confirm.`
            : `Free launch treasury just ran low — you'll pay ${rent} network rent directly. Tap Launch again to confirm.`,
        );
      }

      const tx = Transaction.from(Buffer.from(built.transaction, "base64"));
      // Never sign a server-built tx we have not checked.
      verifyCurveTx(tx, {
        user: publicKey,
        mint: built.mint,
        pool: built.pool,
        config: DBC_PARTNER_CONFIG_MAINNET,
        selfFunded: isSelfFunded,
      });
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

      void fetch("/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet: publicKey,
          name: name.trim(),
          symbol: ticker,
          supply: "1000000000",
          description,
          imageUrl: up.url,
          metadataUri: built.metadataUri,
          mintAddress: built.mint,
          network: "mainnet",
          launchType: "curve",
        }),
      }).catch(() => {});

      analytics.tokenCreated(built.mint, ticker);
      analytics.launchCompleted(built.mint, ticker, "meteora-dbc");
      setDone({ mint: built.mint, pool: built.pool, signature, name: name.trim(), symbol: ticker });
      setStatus("done");
      clearMemeHandoff();
      void refreshBalance();
    } catch (e) {
      botCheck.reset();
      const msg = e instanceof Error ? e.message : String(e);
      analytics.launchFailed(ticker, msg.slice(0, 120));
      setError(/cancel|notallowed|denied|reject/i.test(msg) ? "Cancelled. Nothing was launched." : friendlyError(e, msg));
      setStatus("error");
    }
  };

  if (done) {
    const share = async () => {
      try {
        const how = await shareOrCopy(
          tokenLaunchSharePayload({ name: done.name, symbol: done.symbol, mint: done.mint, origin: window.location.origin }),
        );
        setShared(how === "copied" ? "Copied to clipboard" : "Shared");
      } catch {
        /* cancelled */
      }
    };
    return (
      <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <main className="flex-1 w-full max-w-md mx-auto px-4 pt-6 sm:pt-10 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-12">
          <PageTransition>
            <div className="space-y-5" data-testid="curve-success">
              <div className="text-center space-y-2">
                <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/15 flex items-center justify-center">
                  <Check className="text-emerald-500" size={28} />
                </div>
                <h1 className="text-2xl font-bold tracking-tight">${done.symbol} is trading</h1>
                <p className="text-sm text-gray-500 dark:text-white/50">
                  Live on its bonding curve. Graduates to a Meteora pool at {CURVE_GRADUATION_SOL} SOL.
                </p>
              </div>
              {[
                { label: "Mint address", value: done.mint },
                { label: "Curve pool", value: done.pool },
              ].map((r) => (
                <div key={r.label} className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-2">
                  <p className="text-xs font-semibold text-gray-500 dark:text-white/50">{r.label}</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 min-w-0 break-all text-sm font-mono">{r.value}</code>
                    <CopyButton value={r.value} />
                  </div>
                </div>
              ))}
              <button type="button" onClick={() => void share()} className={`${btnPrimary} w-full text-sm`} data-testid="curve-share">
                <Share2 size={15} /> {shared ?? "Share your launch"}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <Link href={`/token/${done.mint}`} className={`${btnSecondary} min-h-[48px] text-sm`}>
                  Token page
                </Link>
                <a
                  href={jupiterBuyUrl(done.mint)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${btnSecondary} min-h-[48px] text-sm`}
                >
                  Trade on Jupiter
                </a>
              </div>
              <div className="grid gap-2 text-sm">
                {[
                  { href: `https://solscan.io/account/${done.pool}`, label: "Curve pool on Solscan" },
                  { href: `https://solscan.io/tx/${done.signature}`, label: "Transaction on Solscan" },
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
              <button type="button" onClick={reset} className={`${btnUtility} w-full`}>
                <Plus size={15} /> Launch another
              </button>
            </div>
          </PageTransition>
        </main>
      </div>
    );
  }

  const primaryLabel = !publicKey ? (walletLoading ? "Connecting…" : "Connect wallet to launch") : STATUS_LABEL[status];
  const onPrimary = () => {
    if (!publicKey) void connect();
    else void handleLaunch();
  };
  const primaryDisabled = publicKey ? !canSubmit : walletLoading;

  const vanityLabel = vanity.category
    ? (vanity.categories.find((c) => c.id === vanity.category)?.label ?? vanity.category)
    : "Random";
  const previewName = name.trim() || "Token name";
  const previewTicker = symbol.trim() ? "$" + symbol.trim().toUpperCase() : "$TICKER";
  const rentLabel = rentSolLabel(funding.estimatedRentLamports);

  const shortfallNote =
    funding.selfFunded &&
    publicKey &&
    funding.balanceLamports !== null &&
    (() => {
      const short = computeShortfall(
        curveSelfFundedRequired(funding.estimatedRentLamports),
        funding.balanceLamports,
      );
      return short ? (
        <p className="text-center text-xs text-amber-600 dark:text-amber-400" data-testid="curve-rent-insufficient">
          {insufficientSolMessage("curve", short)}
        </p>
      ) : null;
    })();

  const errorNote = error && (
    <div role="alert" className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 text-red-500 text-sm">{error}</div>
  );
  const externalWalletNote = !publicKey && (
    <p className="text-center text-xs text-gray-500">
      Have Phantom or another wallet?{" "}
      <button type="button" className="underline font-medium" onClick={() => void connectExternal()}>
        Connect browser wallet
      </button>
    </p>
  );

  const mechanics: { label: string; value: string; detail: string }[] = [
    { label: "Supply", value: "1B fixed", detail: "Meteora bonding curve · buyers set the price" },
    {
      label: "Graduation",
      value: CURVE_GRADUATION_SOL + " SOL",
      detail: "Meteora DAMM v2 pool · locked liquidity · " + CURVE_MIGRATION_FEE_PCT + "% migration fee",
    },
    funding.selfFunded
      ? { label: "Launch cost", value: rentLabel + " rent", detail: "Self-funded · paid directly from your wallet" }
      : { label: "Launch cost", value: "Free", detail: "sol.new pays the on-chain rent (~" + CURVE_SPONSOR_COST_SOL + " SOL) · you just sign" },
    {
      label: "Anti-sniper fee",
      value: CURVE_ANTI_SNIPER_START_FEE_PCT + "% → " + CURVE_TRADING_FEE_PCT + "%",
      detail: "Over " + CURVE_ANTI_SNIPER_DURATION_SEC + "s, then " + CURVE_TRADING_FEE_PCT + "% trading fee (100% to sol.new)",
    },
    {
      label: "Creator allocation",
      value: "69M (6.9%)",
      detail: CURVE_CREATOR_VEST_CLIFF_DAYS + "-day cliff, then 69-day linear vest",
    },
  ];

  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-md lg:max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 pt-4 sm:pt-8 pb-[calc(14rem+env(safe-area-inset-bottom))] sm:pb-28 lg:pb-12">
        <PageTransition>
          <div className="space-y-4 lg:space-y-6">
            {/* Header strip: title left, live free-launch counter right on desktop */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
              <div className="text-center lg:text-left space-y-1">
                <div className="flex items-center justify-center gap-2 lg:justify-start">
                  <AnimatedIcon icon={TrendingUp} size={26} className="text-orange-500" />
                  <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">Launch on a curve</h1>
                </div>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-white/50" data-testid="curve-explainer">
                  {funding.selfFunded
                    ? "Tradable instantly · graduates at " + CURVE_GRADUATION_SOL + " SOL · you pay " + rentLabel + " rent"
                    : "Tradable instantly · graduates at " + CURVE_GRADUATION_SOL + " SOL · free, sol.new pays"}
                </p>
              </div>
              <div className="hidden lg:block lg:w-[24rem] xl:w-[26rem] lg:shrink-0">
                <FreeLaunchCounter quota={quota} selfFunded={funding.selfFunded} kind="curve" />
              </div>
            </div>

            <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-8 xl:gap-10 lg:space-y-0 lg:items-start">
              {/* Left: launch form */}
              <div className="space-y-4 lg:col-span-7">
                <LaunchTypeChoice active="curve" curveFreeActive={!funding.selfFunded} />

                <div className="lg:hidden">
                  <FreeLaunchCounter quota={quota} selfFunded={funding.selfFunded} kind="curve" />
                </div>

                {fromMeme && (
                  <div data-testid="from-meme-note" className="flex items-center gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-700 dark:text-violet-300">
                    Your meme from sol.new/memes is loaded — just review and continue.
                  </div>
                )}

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
                    <input
                      className={input}
                      placeholder="Token name"
                      value={name}
                      maxLength={NAME_MAX_BYTES}
                      onChange={(e) => setName(e.target.value)}
                      disabled={busy}
                      aria-label="Token name"
                    />
                    <input
                      className={input + " font-mono uppercase"}
                      placeholder="TICKER"
                      value={symbol}
                      maxLength={SYMBOL_MAX_BYTES}
                      onChange={(e) => setSymbol(e.target.value.replace(/\s/g, "").toUpperCase())}
                      disabled={busy}
                      aria-label="Ticker"
                    />
                  </div>
                </div>

                <textarea
                  className={input}
                  placeholder="Description (optional)"
                  rows={2}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={busy}
                  aria-label="Description"
                />

                <VanityStylePicker
                  categories={vanity.categories}
                  loading={vanity.loading}
                  value={vanity.category}
                  onChange={vanity.setCategory}
                  disabled={busy}
                  testIdPrefix="curve-vanity"
                  accent="violet"
                  collapsible
                />

                <SocialLinksInput
                  disabled={busy}
                  fields={[
                    { key: "website", value: website, onChange: setWebsite },
                    { key: "twitter", value: twitter, onChange: setTwitter },
                    { key: "telegram", value: telegram, onChange: setTelegram },
                  ]}
                />

                {/* Curve mechanics as bullets below lg; desktop shows the structured panel on the right */}
                <ul className="lg:hidden text-xs text-gray-500 dark:text-white/50 space-y-1 rounded-2xl border border-black/10 dark:border-white/10 p-3">
                  <li>1B fixed supply on a Meteora bonding curve. Buyers set the price.</li>
                  <li>At {CURVE_GRADUATION_SOL} SOL it graduates to a Meteora DAMM v2 pool with locked liquidity ({CURVE_MIGRATION_FEE_PCT}% migration fee).</li>
                  <li>
                    {funding.selfFunded
                      ? "Self-funded launch: you pay the on-chain rent (" + rentLabel + ") directly from your wallet."
                      : "Free to launch: sol.new pays the on-chain rent (~" + CURVE_SPONSOR_COST_SOL + " SOL). You just sign."}
                  </li>
                  <li>
                    Anti-sniper fee: {CURVE_ANTI_SNIPER_START_FEE_PCT}% → {CURVE_TRADING_FEE_PCT}% over {CURVE_ANTI_SNIPER_DURATION_SEC}s, then {CURVE_TRADING_FEE_PCT}% trading fee (100% to sol.new).
                  </li>
                  <li>
                    Creator allocation: 69M tokens (6.9%) with a {CURVE_CREATOR_VEST_CLIFF_DAYS}-day cliff, then 69-day linear vest.
                  </li>
                </ul>

                <div className="space-y-4 lg:hidden">
                  {shortfallNote}
                  {errorNote}
                  {externalWalletNote}
                  <div className="hidden sm:block">
                    <button
                      type="button"
                      onClick={onPrimary}
                      disabled={primaryDisabled}
                      data-testid="curve-launch"
                      className="w-full rounded-full bg-[#8D54FF] hover:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2"
                    >
                      {busy && <Spinner size={16} className="w-4 h-4" />}
                      {primaryLabel}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right: live preview, mechanics, always-visible CTA (desktop only) */}
              <aside
                className="hidden lg:flex lg:col-span-5 lg:sticky lg:top-20 lg:self-start flex-col gap-4"
                data-testid="curve-desktop-panel"
              >
                <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-4">
                  <p className="text-xs font-semibold text-gray-500 dark:text-white/50">Preview</p>
                  <div className="mt-3 flex items-center gap-3">
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/[0.05] flex items-center justify-center">
                      {imagePreview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={imagePreview} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <ImagePlus size={22} className="text-gray-400" aria-hidden />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={"truncate text-lg font-bold " + (name.trim() ? "" : "text-gray-400 dark:text-white/35")}>{previewName}</p>
                      <p className={"truncate font-mono text-sm " + (symbol.trim() ? "text-orange-600 dark:text-orange-400" : "text-gray-400 dark:text-white/35")}>
                        {previewTicker}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-full border border-black/10 dark:border-white/10 px-2.5 py-1 font-mono text-gray-600 dark:text-white/65">
                      <span className="font-sans text-gray-400 dark:text-white/40">address</span> {vanityLabel}
                    </span>
                    <span
                      className={
                        "inline-flex items-center rounded-full border px-2.5 py-1 font-semibold " +
                        (funding.selfFunded
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")
                      }
                    >
                      {funding.selfFunded ? "Self-funded · you pay " + rentLabel + " rent" : "FREE · sol.new pays rent"}
                    </span>
                  </div>
                  {description.trim() && (
                    <p className="mt-3 line-clamp-2 text-xs text-gray-500 dark:text-white/50">{description.trim()}</p>
                  )}
                </div>

                <div className="rounded-2xl border border-black/10 dark:border-white/10 p-4" data-testid="curve-mechanics">
                  <p className="text-xs font-semibold text-gray-500 dark:text-white/50">How the curve works</p>
                  <dl className="mt-2 divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                    {mechanics.map((m) => (
                      <div key={m.label} className="flex items-baseline justify-between gap-4 py-2.5">
                        <div className="min-w-0">
                          <dt className="text-[11px] text-gray-500 dark:text-white/45">{m.label}</dt>
                          <dd className="mt-0.5 text-[11px] leading-snug text-gray-500 dark:text-white/50">{m.detail}</dd>
                        </div>
                        <dd className="shrink-0 text-right text-sm font-semibold tabular-nums">{m.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="space-y-3">
                  {shortfallNote}
                  {errorNote}
                  <button
                    type="button"
                    onClick={onPrimary}
                    disabled={primaryDisabled}
                    data-testid="curve-launch-desktop"
                    className="w-full rounded-full bg-[#8D54FF] hover:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2"
                  >
                    {busy && <Spinner size={16} className="w-4 h-4" />}
                    {primaryLabel}
                  </button>
                  {externalWalletNote}
                </div>
              </aside>
            </div>
          </div>
        </PageTransition>
      </main>

      {botCheck.siteKey && (
        <div className="mx-auto w-full max-w-6xl px-4 pb-2">
          <LaunchBotCheckBox containerRef={botCheck.containerRef} siteKey={botCheck.siteKey} />
        </div>
      )}
      <div
        data-testid="curve-sticky"
        className="sm:hidden fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 px-3 pb-2 pt-2 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-black dark:via-black/95 pointer-events-none"
      >
        <button
          type="button"
          onClick={onPrimary}
          disabled={primaryDisabled}
          className="pointer-events-auto w-full rounded-full bg-[#8D54FF] active:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2"
        >
          {busy && <Spinner size={16} className="w-4 h-4" />}
          {primaryLabel}
        </button>
      </div>
    </div>
  );
}
