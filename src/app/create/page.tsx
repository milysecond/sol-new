"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Copy, ExternalLink, ImagePlus, Plus, Sparkles, X } from "lucide-react";
import { Connection, Transaction } from "@solana/web3.js";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { AnimatedIcon } from "@/components/animated-icon";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { useImagePaste } from "@/lib/use-image-paste";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { broadcastSignedTx } from "@/lib/broadcast-tx";
import { friendlyError } from "@/lib/friendly-errors";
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

const shortAddr = (a: string) => `${a.slice(0, 10)}…${a.slice(-6)}`;

/** Address with its vanity tag highlighted (prefix at the start or suffix at the end). */
function VanityLabel({
  address,
  pick,
  full = false,
}: {
  address: string;
  pick: { address: string; kind: "prefix" | "suffix"; tag: string } | null;
  full?: boolean;
}) {
  const shown = full ? address : shortAddr(address);
  const tag = pick && pick.address === address ? pick.tag : "";
  if (tag && pick?.kind === "prefix" && address.startsWith(tag)) {
    return (
      <>
        <span className="font-bold text-orange-500">{tag}</span>
        {shown.slice(tag.length)}
      </>
    );
  }
  if (tag && pick?.kind === "suffix" && address.endsWith(tag)) {
    return (
      <>
        {shown.slice(0, shown.length - tag.length)}
        <span className="font-bold text-orange-500">{tag}</span>
      </>
    );
  }
  return <>{shown}</>;
}

const IMAGE_MAX_BYTES = 96 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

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

/** Downscale stills that are over the storage limit (GIFs keep animation, so must already fit). */
async function fitImage(file: File): Promise<File> {
  if (file.size <= IMAGE_MAX_BYTES) return file;
  if (file.type === "image/gif") throw new Error("GIFs must be under 96 KB. Try a smaller GIF or a PNG/JPG.");
  const bmp = await createImageBitmap(file);
  for (const [side, q] of [
    [512, 0.85],
    [512, 0.7],
    [384, 0.7],
    [256, 0.7],
  ] as const) {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
    const out = blob && blob.type === "image/webp" ? blob : await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (out && out.size <= IMAGE_MAX_BYTES) {
      return new File([out], file.name.replace(/\.\w+$/, out.type === "image/webp" ? ".webp" : ".jpg"), { type: out.type });
    }
  }
  throw new Error("Image is too large. Try a smaller one.");
}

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

export default function CreateTokenPage() {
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
  const [vanityMint, setVanityMint] = useState<string | null>(null);
  const [vanityOpen, setVanityOpen] = useState(false);
  const [vanityList, setVanityList] = useState<string[]>([]);
  const [vanityCount, setVanityCount] = useState<number | null>(null);
  const [vanityQuery, setVanityQuery] = useState("");
  const [vanityLoading, setVanityLoading] = useState(false);
  const [vanityCats, setVanityCats] = useState<{ id: string; label: string; kind: "prefix" | "suffix"; available: number }[]>([]);
  const [vanityCat, setVanityCat] = useState("NEW");
  const [vanityPick, setVanityPick] = useState<{ address: string; kind: "prefix" | "suffix"; tag: string } | null>(null);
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
  useImagePaste(acceptImage);

  const busy = status !== "idle" && status !== "error" && status !== "done";
  const nameBytes = new TextEncoder().encode(name.trim()).length;
  const symbolBytes = new TextEncoder().encode(symbol.trim()).length;
  const supplyOk = useMemo(() => rawSupply(supply, decimals) !== null, [supply, decimals]);
  const canSubmit =
    !busy && nameBytes > 0 && nameBytes <= NAME_MAX_BYTES && symbolBytes > 0 && symbolBytes <= SYMBOL_MAX_BYTES && supplyOk && !!imageFile;

  const loadVanity = useCallback(async (q: string, category = "NEW") => {
    setVanityLoading(true);
    try {
      const res = await fetch(
        `/api/create/vanity?category=${encodeURIComponent(category)}&limit=30${q ? `&q=${encodeURIComponent(q)}` : ""}`,
        { cache: "no-store" },
      );
      const j = (await res.json()) as {
        ok?: boolean;
        available?: number;
        addresses?: string[];
        categories?: { id: string; label: string; kind: "prefix" | "suffix"; available: number }[];
      };
      if (j.ok && j.categories) setVanityCats(j.categories);
      if (j.ok) {
        setVanityList(j.addresses || []);
        setVanityCount(j.available ?? 0);
      }
    } catch {
      /* picker just shows nothing */
    } finally {
      setVanityLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVanity("");
  }, [loadVanity]);

  useEffect(() => {
    if (!vanityOpen) return;
    const t = setTimeout(() => void loadVanity(vanityQuery.trim(), vanityCat), 250);
    return () => clearTimeout(t);
  }, [vanityQuery, vanityOpen, loadVanity, vanityCat]);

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
    setVanityMint(null);
    setVanityPick(null);
    setVanityQuery("");
    setDone(null);
    void loadVanity("");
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
      const fitted = await fitImage(imageFile);
      const form = new FormData();
      form.append("image", fitted);
      const up = await fetch("/api/create/upload", { method: "POST", body: form });
      const upJson = (await up.json().catch(() => ({}))) as { url?: string; contentType?: string; error?: string };
      if (!up.ok || !upJson.url) throw new Error(upJson.error || "Image upload failed");

      setStatus("building");
      const res = await fetch("/api/create/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: publicKey,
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
          vanityMint: vanityMint || undefined,
        }),
      });
      const built = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        transaction?: string;
        mint?: string;
        signature?: string;
        metadataUri?: string;
        blockhash?: string;
        lastValidBlockHeight?: number;
      };
      if (!res.ok || !built.ok || !built.transaction || !built.mint) throw new Error(built.error || "Could not prepare token");

      const tx = Transaction.from(Buffer.from(built.transaction, "base64"));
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
      const raw = signed.serialize({ requireAllSignatures: true, verifySignatures: false });
      const signature = await broadcastSignedTx(raw, { rpc, rotateMainnetRpc, skipPreflight: false });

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
      void refreshBalance();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/just taken/i.test(msg)) {
        setVanityMint(null);
        void loadVanity("");
      }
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
                    className="flex items-center justify-between rounded-xl border border-black/10 dark:border-white/10 px-4 py-3 hover:border-orange-400/50"
                  >
                    {l.label}
                    <ExternalLink size={14} className="text-gray-400" />
                  </a>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href={`/portfolio/${done.owner}`}
                  className="rounded-2xl bg-orange-500 text-white font-semibold min-h-[48px] flex items-center justify-center text-sm"
                >
                  View in Portfolio
                </Link>
                <button
                  type="button"
                  onClick={reset}
                  className="rounded-2xl border border-black/10 dark:border-white/15 font-semibold min-h-[48px] flex items-center justify-center gap-1.5 text-sm"
                >
                  <Plus size={15} /> Create another
                </button>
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

  const primaryLabel = !publicKey ? (walletLoading ? "Connecting…" : "Connect wallet to create") : STATUS_LABEL[status];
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
                No bonding curve, no LP. Free: sol.new pays.
              </p>
            </div>

            <div className="space-y-4">
            <div className="flex gap-3 items-start">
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

            {(vanityCount === null || vanityCount > 0 || vanityMint) && (
              <button
                type="button"
                onClick={() => setVanityOpen(true)}
                disabled={busy}
                data-testid="vanity-row"
                className="w-full flex items-center gap-2 rounded-2xl border border-black/10 dark:border-white/10 px-4 py-2.5 text-left disabled:opacity-50"
              >
                <span className="text-sm text-gray-600 dark:text-white/60 shrink-0">Token address</span>
                <span className="flex-1 min-w-0 text-right text-sm font-mono truncate" data-testid="vanity-value">
                  {vanityMint ? <VanityLabel address={vanityMint} pick={vanityPick} /> : (
                    <span className="font-sans text-gray-500 dark:text-white/50">
                      Random{vanityCats.length ? ` · ${vanityCats.length} styles to pick from` : ""}
                    </span>
                  )}
                </span>
                <span className="text-xs font-semibold text-orange-500 shrink-0">{vanityMint ? "Change" : "Pick"}</span>
              </button>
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

            <div className="space-y-3">
              <p className="text-xs font-semibold text-gray-600 dark:text-white/60">Socials <span className="font-normal text-gray-400">(optional)</span></p>
                <div className="space-y-3">
                  {[
                    { id: "website", label: "Website", v: website, set: setWebsite, ph: "https://…" },
                    { id: "twitter", label: "X / Twitter", v: twitter, set: setTwitter, ph: "@handle or https://x.com/…" },
                    { id: "telegram", label: "Telegram", v: telegram, set: setTelegram, ph: "https://t.me/…" },
                    { id: "discord", label: "Discord", v: discord, set: setDiscord, ph: "https://discord.gg/…" },
                  ].map((f) => (
                    <div key={f.id}>
                      <label className={label} htmlFor={`ct-${f.id}`}>{f.label}</label>
                      <input id={`ct-${f.id}`} className={input} placeholder={f.ph} value={f.v} onChange={(e) => f.set(e.target.value)} disabled={busy} inputMode="url" autoCapitalize="none" autoCorrect="off" />
                    </div>
                  ))}
                </div>
            </div>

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
              Free: sol.new pays the network fees · 1 free token per wallet per day
            </p>

            {network !== "mainnet" && (
              <p className="text-xs text-amber-600 dark:text-amber-400">Token creation runs on mainnet. Switch network in the menu.</p>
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
                className="w-full rounded-2xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-white font-semibold min-h-[52px] flex items-center justify-center gap-2"
              >
                {busy && <Spinner size={16} className="w-4 h-4" />}
                {primaryLabel}
              </button>
            </div>
          </div>
        </PageTransition>
      </main>

      {vanityOpen && (
        <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Choose token address">
          <button type="button" aria-label="Close" className="absolute inset-0 bg-black/50" onClick={() => setVanityOpen(false)} />
          <div
            data-testid="vanity-sheet"
            className="relative w-full sm:max-w-md bg-white dark:bg-black border border-black/10 dark:border-white/10 rounded-t-2xl sm:rounded-2xl pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[min(80dvh,640px)] flex flex-col"
          >
            <div className="flex items-center justify-between px-4 pt-4 pb-2">
              <div>
                <p className="font-semibold">Token address</p>
                <p className="text-xs text-gray-500 dark:text-white/45">
                  Pre-made addresses{vanityCats.length ? ` · ${vanityCats.length} styles` : ""}
                </p>
              </div>
              <button type="button" onClick={() => setVanityOpen(false)} aria-label="Close" className="p-2 text-gray-400">
                <X size={18} />
              </button>
            </div>
            {vanityCats.length > 0 && (
              <div className="px-4 pb-2 flex gap-1.5 overflow-x-auto overscroll-x-contain" data-testid="vanity-cats">
                {vanityCats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    data-testid="vanity-cat"
                    onClick={() => {
                      setVanityCat(c.id);
                      setVanityList([]);
                    }}
                    className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold font-mono transition ${
                      vanityCat === c.id
                        ? "border-orange-500 bg-orange-500/10 text-orange-600 dark:text-orange-400"
                        : "border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60"
                    }`}
                  >
                    {c.label} <span className="font-sans font-normal opacity-60">{c.available.toLocaleString()}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="px-4 pb-2">
              <input
                className={input}
                placeholder="Search within this style"
                value={vanityQuery}
                onChange={(e) => setVanityQuery(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                data-testid="vanity-search"
              />
            </div>
            <div className="overflow-y-auto overscroll-contain px-2 pb-2">
              <button
                type="button"
                onClick={() => {
                  setVanityMint(null);
                  setVanityPick(null);
                  setVanityOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-3 rounded-xl text-sm ${!vanityMint ? "bg-orange-500/10" : ""}`}
              >
                <span>Random address</span>
                {!vanityMint && <Check size={16} className="text-orange-500" />}
              </button>
              {vanityLoading && !vanityList.length && <p className="px-3 py-3 text-sm text-gray-400">Loading…</p>}
              {!vanityLoading && !vanityList.length && <p className="px-3 py-3 text-sm text-gray-400">No matching addresses.</p>}
              {vanityList.map((a) => (
                <button
                  key={a}
                  type="button"
                  data-testid="vanity-option"
                  onClick={() => {
                    const c = vanityCats.find((x) => x.id === vanityCat);
                    setVanityMint(a);
                    setVanityPick(c ? { address: a, kind: c.kind, tag: c.label.replace("…", "") } : null);
                    setVanityOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-3 rounded-xl text-sm font-mono ${vanityMint === a ? "bg-orange-500/10" : ""}`}
                >
                  <span className="truncate">
                    <VanityLabel address={a} pick={(() => { const c = vanityCats.find((x) => x.id === vanityCat); return c ? { address: a, kind: c.kind, tag: c.label.replace("…", "") } : null; })()} full />
                  </span>
                  {vanityMint === a && <Check size={16} className="text-orange-500 shrink-0" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div
        data-testid="create-sticky"
        className="sm:hidden fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 px-3 pb-2 pt-2 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-black dark:via-black/95 pointer-events-none"
      >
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
