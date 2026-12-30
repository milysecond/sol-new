"use client";

import { SocialLinksInput } from "@/components/social-links-input";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, Flame, ArrowLeft, Check, ChevronDown, Copy, ExternalLink, ImagePlus, Lock, ShieldCheck } from "lucide-react";
import type { Keypair } from "@solana/web3.js";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { ImageDropZone } from "@/components/image-drop";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { uploadImage } from "@/lib/api";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import { metadataUpdateMessage } from "@/lib/metadata-update";
import { friendlyError } from "@/lib/friendly-errors";
import { NAME_MAX_BYTES, SYMBOL_MAX_BYTES } from "@/lib/create-token/token";
import {
  type HolderBalance,
  type ManageAction,
  capabilitiesFor,
  formatRawAmount,
  mintHeadroom,
  parseAddress,
  parseUiAmount,
  percentOfRaw,
  validateBurn,
  type TokenState,
} from "@/lib/manage-token/token";
import { jupiterBuyUrl, sendTokenHref } from "@/lib/manage-token/links";
import { IMAGE_TYPES, requestBuild, signSendConfirm, uploadLogo } from "@/lib/manage-token/client";
import { AddressInput } from "@/components/address-input";
import { ResolvedDomainRecipient, useResolvedDomainRecipient } from "@/components/resolved-domain-recipient";
import { btnSecondary, btnUtility } from "@/lib/ui-buttons";

type Offchain = { image: string; description: string; website: string; twitter: string; telegram: string; discord: string };
type PublicToken = Omit<TokenState, "metadata"> & {
  metadata: { name: string; symbol: string; uri: string; updateAuthority: string; isMutable: boolean } | null;
};

/** Metadata JSON served by sol.new itself (/metadata/<16 hex>.json): editable for free with a signed PATCH, no on-chain tx. */
const HOSTED_URI_RE = /\/metadata\/[a-f0-9]{16}\.json$/;
const HOSTED_EXTRA_SOCIALS = ["instagram", "github", "youtube", "tiktok"] as const;
type ExtraSocial = (typeof HOSTED_EXTRA_SOCIALS)[number];
const EXTRA_LABEL: Record<ExtraSocial, [string, string]> = {
  instagram: ["Instagram", "@handle"],
  github: ["GitHub", "@handle or link"],
  youtube: ["YouTube", "https://youtube.com/…"],
  tiktok: ["TikTok", "@handle"],
};
type HostedState = { wallet: string; metadata: Record<string, unknown> | null; external: boolean };
type EditMode = "hosted" | "onchain";

type Stage = "auth" | "uploading" | "building" | "signing" | "sending" | "confirming";
const STAGE_LABEL: Record<Stage, string> = {
  auth: "Confirm with Face ID…",
  uploading: "Uploading logo…",
  building: "Preparing…",
  signing: "Approve in your wallet…",
  sending: "Sending…",
  confirming: "Confirming on Solana…",
};

const DANGER: Record<"revokeMint" | "revokeFreeze" | "lock", { title: string; desc: string; confirm: string }> = {
  revokeMint: {
    title: "Revoke mint authority",
    desc: "Supply becomes fixed forever. Nobody, including you, can mint more.",
    confirm: "Revoke mint forever",
  },
  revokeFreeze: {
    title: "Revoke freeze authority",
    desc: "Nobody can ever freeze holders' tokens. Many buyers look for this.",
    confirm: "Revoke freeze forever",
  },
  lock: {
    title: "Lock metadata",
    desc: "Name, ticker, logo and socials can never be changed again.",
    confirm: "Lock metadata forever",
  },
};

const input =
  "w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-[16px] sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-white/30 focus:outline-none focus:border-orange-400/60 focus:ring-1 focus:ring-orange-400/30 transition disabled:opacity-50";
const label = "block text-xs font-semibold text-gray-600 dark:text-white/60 mb-1.5";
const card = "rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-3";
const primaryBtn =
  "w-full rounded-2xl bg-[#8D54FF] hover:bg-[#7C3FF0] disabled:opacity-40 text-white font-semibold min-h-[48px] flex items-center justify-center gap-2 text-sm";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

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
      className="shrink-0 rounded-lg border border-black/10 dark:border-white/10 px-2 py-1 text-xs font-medium flex items-center gap-1"
      aria-label="Copy mint address"
    >
      {ok ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

function Badge({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
        on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-black/5 dark:bg-white/5 text-gray-400 line-through"
      }`}
    >
      {on && <Check size={11} />}
      {children}
    </span>
  );
}

function AuthorityRow({ name, value, me }: { name: string; value: string | null; me: string | null }) {
  return (
    <div className="flex items-center justify-between text-xs py-1">
      <span className="text-gray-500 dark:text-white/50">{name}</span>
      <span className="font-mono">
        {value === null ? <span className="text-emerald-600 dark:text-emerald-400 font-sans font-semibold">Revoked</span> : value === me ? <span className="font-sans font-semibold text-orange-500">You</span> : short(value)}
      </span>
    </div>
  );
}

export default function ManageTokenPage() {
  const params = useParams<{ mint: string }>();
  const mintParam = String(params?.mint ?? "");
  const mintValid = !!parseAddress(mintParam);
  const { publicKey, walletLabel, walletKind, connect, connectExternal, loading: walletLoading } = useWallet();
  const { network, rpc, rotateMainnetRpc } = useNetwork();

  const [token, setToken] = useState<PublicToken | null>(null);
  const [offchain, setOffchain] = useState<Offchain | null>(null);
  const [balance, setBalance] = useState<HolderBalance | null>(null);
  const [burnAmount, setBurnAmount] = useState("");
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Edit form
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [discord, setDiscord] = useState("");
  const [hosted, setHosted] = useState<HostedState | null>(null);
  const [mode, setMode] = useState<EditMode>("hosted");
  const [extras, setExtras] = useState<Record<ExtraSocial, string>>({ instagram: "", github: "", youtube: "", tiktok: "" });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Mint form
  const [amount, setAmount] = useState("");
  const [showRecipient, setShowRecipient] = useState(false);
  const [recipient, setRecipient] = useState("");
  const recipientResolution = useResolvedDomainRecipient(showRecipient ? recipient : "");

  const [showDanger, setShowDanger] = useState(false);
  const [confirming, setConfirming] = useState<keyof typeof DANGER | null>(null);

  const [busy, setBusy] = useState<{ action: ManageAction; stage: Stage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ text: string; signature?: string } | null>(null);

  const load = useCallback(async () => {
    if (!mintValid) {
      setLoadError("That doesn't look like a token address");
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const hostedReq = fetch(`/api/token/${mintParam}/metadata`, { cache: "no-store" })
        .then(async (r) => (r.ok ? ((await r.json()) as { wallet?: string; metadata?: Record<string, unknown> | null; hostedExternally?: boolean }) : null))
        .catch(() => null);
      const res = await fetch(`/api/manage/token/${mintParam}${publicKey ? `?owner=${encodeURIComponent(publicKey)}` : ""}`, { cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        token?: PublicToken;
        offchain?: Offchain | null;
        balance?: HolderBalance | null;
      };
      if (!res.ok || !j.ok || !j.token) throw new Error(j.error || "Couldn't load this token");
      setToken(j.token);
      setOffchain(j.offchain ?? null);
      setBalance(j.balance ?? null);
      setLoadError(null);
      const md = j.token.metadata;
      const oc = j.offchain;
      setName(md?.name ?? "");
      setSymbol(md?.symbol ?? "");
      setDescription(oc?.description ?? "");
      setWebsite(oc?.website ?? "");
      setTwitter(oc?.twitter ?? "");
      setTelegram(oc?.telegram ?? "");
      setDiscord(oc?.discord ?? "");
      const h = await hostedReq;
      setHosted(h?.wallet ? { wallet: h.wallet, metadata: h.metadata ?? null, external: !!h.hostedExternally } : null);
      const hm = h?.metadata ?? {};
      const str = (k: string) => (typeof hm[k] === "string" ? (hm[k] as string) : "");
      setExtras({ instagram: str("instagram"), github: str("github"), youtube: str("youtube"), tiktok: str("tiktok") });
      setImageFile(null);
      setImagePreview(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't load this token");
    } finally {
      setLoading(false);
    }
  }, [mintParam, mintValid, publicKey]);

  useEffect(() => {
    void load();
  }, [load]);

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

  const cap = token ? capabilitiesFor(token, publicKey) : null;
  const anyCap = !!cap && Object.values(cap).some(Boolean);

  const run = async (action: ManageAction, payload: Record<string, unknown>, doneText: string, opts?: { logo?: File | null; verifyRecipient?: () => Promise<string> }): Promise<boolean> => {
    if (!publicKey || busy) return false;
    if (network !== "mainnet") {
      setError("Switch to mainnet to manage a token.");
      return false;
    }
    setError(null);
    setSuccess(null);
    const stage = (s: Stage) => setBusy({ action, stage: s });
    try {
      let passkey: Keypair | null = null;
      if (walletKind !== "external") {
        stage("auth");
        const { keypair } = await getPasskeyKeypair(publicKey);
        if (keypair.publicKey.toBase58() !== publicKey) {
          throw new Error(`That passkey belongs to a different wallet. Pick the passkey for ${walletLabel || publicKey}.`);
        }
        passkey = keypair;
      }
      if (opts?.verifyRecipient) {
        const verified = await opts.verifyRecipient();
        if (verified !== payload.recipient) throw new Error("Check the recipient and try again.");
      }
      const body: Record<string, unknown> = { owner: publicKey, mint: mintParam, action, signFirst: !passkey, ...payload };
      if (opts?.logo) {
        stage("uploading");
        const up = await uploadLogo(opts.logo);
        body.imageUrl = up.url;
        body.imageContentType = up.contentType;
      }
      stage("building");
      const built = await requestBuild(body);
      const wantsAmount = action === "mint" || action === "burn";
      const rawAmount = wantsAmount && token ? parseUiAmount(String(payload.amount ?? ""), token.decimals) ?? undefined : undefined;
      const signature = await signSendConfirm(built, {
        passkey,
        expect: {
          user: publicKey,
          mint: mintParam,
          action,
          rawAmount,
          recipient: typeof payload.recipient === "string" && payload.recipient.trim() ? payload.recipient.trim() : undefined,
          decimals: token?.decimals,
        },
        rpc,
        rotateMainnetRpc,
        onStage: stage,
      });
      setSuccess({ text: doneText, signature });
      setConfirming(null);
      if (action === "mint") setAmount("");
      await load();
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/cancel|notallowed|denied|reject/i.test(msg) ? "Cancelled. Nothing changed." : friendlyError(e, msg));
      return false;
    } finally {
      setBusy(null);
    }
  };

  // Hosted editing: free, signed PATCH to /api/token/:mint/metadata. Passkey wallets only
  // (external wallets can't sign messages here) and only the wallet that created the token.
  const hostedEligible =
    !!hosted?.metadata && !hosted.external && !!publicKey && hosted.wallet === publicKey && walletKind !== "external" && HOSTED_URI_RE.test(token?.metadata?.uri ?? "");
  const onchainEligible = !!cap?.updateMetadata && !!token?.metadata;
  const effectiveMode: EditMode = hostedEligible && (mode === "hosted" || !onchainEligible) ? "hosted" : "onchain";

  const saveHosted = async () => {
    if (!publicKey || !hosted || busy) return;
    setError(null);
    setSuccess(null);
    const stage = (s: Stage) => setBusy({ action: "update", stage: s });
    try {
      stage("auth");
      const { keypair } = await getPasskeyKeypair(publicKey);
      if (keypair.publicKey.toBase58() !== publicKey) {
        throw new Error(`That passkey belongs to a different wallet. Pick the passkey for ${walletLabel || publicKey}.`);
      }
      let nextImage = (typeof hosted.metadata?.image === "string" ? hosted.metadata.image : "") || offchain?.image || "";
      if (imageFile) {
        stage("uploading");
        nextImage = (await uploadImage(imageFile)).url;
      }
      const updates: Record<string, string | null> = {
        description: description.trim() || null,
        image: nextImage || null,
        website: website.trim() || null,
        twitter: twitter.trim() || null,
        telegram: telegram.trim() || null,
        discord: discord.trim() || null,
      };
      for (const k of HOSTED_EXTRA_SOCIALS) updates[k] = extras[k].trim() || null;
      const nonce = Date.now();
      const sig = ed25519.sign(new TextEncoder().encode(await metadataUpdateMessage(mintParam, nonce, updates)), keypair.secretKey.slice(0, 32));
      stage("sending");
      const res = await fetch(`/api/token/${mintParam}/metadata`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signer: publicKey, signature: bs58.encode(sig), nonce, updates }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(j.error || "Update failed");
      setSuccess({ text: "Details updated. Indexers may take a few minutes to refresh." });
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/cancel|notallowed|denied|reject/i.test(msg) ? "Cancelled. Nothing changed." : friendlyError(e, msg));
    } finally {
      setBusy(null);
    }
  };

  const nameBytes = new TextEncoder().encode(name.trim()).length;
  const symbolBytes = new TextEncoder().encode(symbol.trim()).length;
  const md = token?.metadata;
  const dirty =
    !!md &&
    (name.trim() !== md.name ||
      symbol.trim().toUpperCase() !== md.symbol ||
      description.trim() !== (offchain?.description ?? "") ||
      website.trim() !== (offchain?.website ?? "") ||
      twitter.trim() !== (offchain?.twitter ?? "") ||
      telegram.trim() !== (offchain?.telegram ?? "") ||
      discord.trim() !== (offchain?.discord ?? "") ||
      !!imageFile);
  const hm = hosted?.metadata ?? {};
  const hostedDirty =
    description.trim() !== (offchain?.description ?? "") ||
    website.trim() !== (offchain?.website ?? "") ||
    twitter.trim() !== (offchain?.twitter ?? "") ||
    telegram.trim() !== (offchain?.telegram ?? "") ||
    discord.trim() !== (offchain?.discord ?? "") ||
    HOSTED_EXTRA_SOCIALS.some((k) => extras[k].trim() !== (typeof hm[k] === "string" ? (hm[k] as string) : "")) ||
    !!imageFile;
  const canSaveHosted = hostedDirty && !busy;
  const canSave = dirty && nameBytes > 0 && nameBytes <= NAME_MAX_BYTES && symbolBytes > 0 && symbolBytes <= SYMBOL_MAX_BYTES && !busy;

  const rawMint = token ? parseUiAmount(amount, token.decimals) : null;
  const mintTooBig = !!token && rawMint !== null && rawMint > mintHeadroom(BigInt(token.supply));
  const recipientOk =
    !showRecipient ||
    !recipient.trim() ||
    (recipientResolution.isDomain
      ? !!recipientResolution.address && !recipientResolution.resolving
      : !!parseAddress(recipient));
  const canMint = rawMint !== null && !mintTooBig && recipientOk && !busy;

  const label_ = (a: ManageAction, idle: string) => (busy?.action === a ? STAGE_LABEL[busy.stage] : idle);
  const image = imagePreview || offchain?.image || "";

  const heldRaw = balance?.account ? BigInt(balance.raw || "0") : BigInt(0);
  const holdsToken = heldRaw > BigInt(0);
  const burnCheck = token && burnAmount ? validateBurn(burnAmount, token.decimals, balance) : null;
  const canBurn = !!burnCheck?.ok && !busy;
  const sym = md?.symbol ? `$${md.symbol}` : "tokens";

  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-4 sm:pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:pb-12">
        <PageTransition>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs text-gray-500 dark:text-white/50">
              <Link href="/manage" className={btnUtility} data-testid="manage-back">
                <ArrowLeft size={13} /> All tokens
              </Link>
              {hosted && (
                <Link href={`/token/${mintParam}`} className={btnUtility} data-testid="manage-token-page">
                  Token page
                </Link>
              )}
            </div>

            {loading && !token ? (
              <div className="flex justify-center py-16">
                <Spinner size={20} className="w-5 h-5" />
              </div>
            ) : loadError && !token ? (
              <div className={`${card} text-center`} data-testid="manage-error">
                <p className="text-sm">{loadError}</p>
                <Link href="/manage" className={`${btnSecondary} mt-3`}>
                  Try another address
                </Link>
              </div>
            ) : token ? (
              <>
                {/* Header */}
                <div className="flex items-center gap-3" data-testid="manage-header">
                  {offchain?.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={offchain.image} alt="" className="h-14 w-14 rounded-full object-cover bg-black/5" />
                  ) : (
                    <div className="h-14 w-14 rounded-full bg-orange-500/15" />
                  )}
                  <div className="flex-1 min-w-0">
                    <h1 className="text-xl font-bold tracking-tight truncate">{md?.name || "Unnamed token"}</h1>
                    <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-white/50">
                      <span className="font-mono">{md?.symbol ? `$${md.symbol}` : ""}</span>
                      <span className="font-mono">{short(token.mint)}</span>
                      <CopyButton value={token.mint} />
                      <a href={`https://solscan.io/token/${token.mint}`} target="_blank" rel="noopener noreferrer" aria-label="Solscan">
                        <ExternalLink size={12} />
                      </a>
                    </div>
                  </div>
                </div>

                <div className={card}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-gray-500 dark:text-white/50">Supply</span>
                    <span className="font-mono" data-testid="manage-supply">{formatRawAmount(token.supply, token.decimals)}</span>
                  </div>
                  <AuthorityRow name="Mint authority" value={token.mintAuthority} me={publicKey} />
                  <AuthorityRow name="Freeze authority" value={token.freezeAuthority} me={publicKey} />
                  <AuthorityRow name="Update authority" value={md ? md.updateAuthority : null} me={publicKey} />
                  <div className="flex items-center justify-between text-xs py-1">
                    <span className="text-gray-500 dark:text-white/50">Metadata</span>
                    <span className="font-semibold">{!md ? "None" : md.isMutable ? "Editable" : "Locked"}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={jupiterBuyUrl(token.mint)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="manage-buy-jupiter"
                    className={`${btnSecondary} text-sm`}
                  >
                    Buy on Jupiter
                  </a>
                  <Link
                    href={sendTokenHref(token.mint)}
                    data-testid="manage-send"
                    className={`${btnSecondary} text-sm`}
                  >
                    Send
                  </Link>
                </div>
                <Link
                  href={`/pool?mint=${encodeURIComponent(token.mint)}`}
                  data-testid="manage-create-lp"
                  className="inline-flex rounded-full border border-orange-400/40 text-orange-600 dark:text-orange-300 font-semibold min-h-[48px] items-center justify-center text-sm touch-manipulation active:scale-[0.98] transition hover:bg-orange-500/10"
                >
                  Create LP on Meteora
                </Link>

                {/* Wallet / capability status */}
                {!publicKey ? (
                  <div className="space-y-2">
                    <button type="button" onClick={() => void connect()} disabled={walletLoading} className={primaryBtn}>
                      {walletLoading ? "Connecting…" : "Connect wallet to manage"}
                    </button>
                    <p className="text-center text-xs text-gray-500">
                      Have Phantom or another wallet?{" "}
                      <button type="button" className="underline font-medium" onClick={() => void connectExternal()}>
                        Connect browser wallet
                      </button>
                    </p>
                  </div>
                ) : anyCap || hostedEligible ? (
                  <div className="flex flex-wrap gap-1.5" data-testid="manage-caps">
                    <Badge on={cap!.updateMetadata || hostedEligible}>Update metadata</Badge>
                    <Badge on={cap!.mint}>Mint supply</Badge>
                    <Badge on={cap!.revokeMint || cap!.revokeFreeze || cap!.lock}>Revoke authorities</Badge>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] p-4 text-sm flex gap-2" data-testid="manage-readonly">
                    <ShieldCheck size={16} className="shrink-0 mt-0.5 text-gray-400" />
                    <p>
                      <span className="font-semibold">Read-only.</span> {walletLabel || short(publicKey)} has no authority over this token. Connect the wallet that created it to make changes.
                    </p>
                  </div>
                )}

                {success && (
                  <div className="rounded-2xl bg-emerald-500/10 p-3 text-sm flex items-center gap-2" data-testid="manage-success">
                    <Check size={16} className="text-emerald-500 shrink-0" />
                    <span className="flex-1">{success.text}</span>
                    {success.signature && (
                      <a href={`https://solscan.io/tx/${success.signature}`} target="_blank" rel="noopener noreferrer" className="text-xs underline">
                        View tx
                      </a>
                    )}
                  </div>
                )}
                {error && <p className="text-sm text-red-500" data-testid="manage-action-error">{error}</p>}

                {/* Edit metadata */}
                {(onchainEligible || hostedEligible) && md && (
                  <section className={card} data-testid="manage-edit">
                    <h2 className="text-sm font-semibold">Edit details</h2>
                    {hostedEligible && onchainEligible && (
                      <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/5 dark:bg-white/5 p-1 text-xs font-semibold" role="tablist" aria-label="Where to save">
                        {([
                          ["hosted", "Hosted (instant)"],
                          ["onchain", "On-chain (Irys)"],
                        ] as const).map(([m, l]) => (
                          <button
                            key={m}
                            type="button"
                            role="tab"
                            aria-selected={effectiveMode === m}
                            data-testid={`manage-mode-${m}`}
                            onClick={() => setMode(m)}
                            disabled={!!busy}
                            className={`rounded-lg py-2 transition ${effectiveMode === m ? "bg-white dark:bg-white/15 shadow-sm" : "text-gray-500 dark:text-white/50"}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-gray-500 dark:text-white/50" data-testid="manage-mode-hint">
                      {effectiveMode === "hosted"
                        ? "Saved to sol.new-hosted metadata. Free and instant, no transaction. Name and ticker are fixed on-chain; switch to On-chain to change them."
                        : "Uploads new metadata and logo to Irys, then updates the on-chain URI with one sponsored transaction."}
                    </p>
                    <div className="flex gap-3 items-start">
                      <ImageDropZone onImage={acceptImage} enabled={!busy}>
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        disabled={!!busy}
                        className="relative h-[5.25rem] w-[5.25rem] shrink-0 rounded-2xl border-2 border-dashed border-black/15 dark:border-white/15 flex flex-col items-center justify-center overflow-hidden bg-black/[0.03] dark:bg-white/[0.03] disabled:opacity-50"
                        aria-label="Change logo"
                      >
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={image} alt="Token logo" className="h-full w-full object-cover" />
                        ) : (
                          <ImagePlus size={22} className="text-gray-400" />
                        )}
                        <span className="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[10px] py-0.5">Change</span>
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
                          <label className={label} htmlFor="mt-name">Name</label>
                          <input id="mt-name" className={input} value={name} maxLength={NAME_MAX_BYTES} onChange={(e) => setName(e.target.value)} disabled={!!busy || effectiveMode === "hosted"} />
                        </div>
                        <div>
                          <label className={label} htmlFor="mt-symbol">Ticker</label>
                          <input
                            id="mt-symbol"
                            className={`${input} font-mono uppercase`}
                            value={symbol}
                            maxLength={SYMBOL_MAX_BYTES}
                            autoCapitalize="characters"
                            onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/\s/g, ""))}
                            disabled={!!busy || effectiveMode === "hosted"}
                          />
                        </div>
                      </div>
                    </div>
                    <div>
                      <label className={label} htmlFor="mt-desc">Description</label>
                      <textarea id="mt-desc" rows={2} maxLength={1000} className={`${input} resize-none`} value={description} onChange={(e) => setDescription(e.target.value)} disabled={!!busy} />
                    </div>
                    <SocialLinksInput
                      disabled={!!busy}
                      fields={[
                        { key: "website", value: website, onChange: setWebsite, placeholder: "Website: https://" },
                        { key: "twitter", value: twitter, onChange: setTwitter, placeholder: "X: @handle or link" },
                        { key: "telegram", value: telegram, onChange: setTelegram, placeholder: "Telegram: t.me/…" },
                        { key: "discord", value: discord, onChange: setDiscord, placeholder: "Discord: discord.gg/…" },
                        ...(effectiveMode === "hosted"
                          ? HOSTED_EXTRA_SOCIALS.map((k) => ({
                              key: k,
                              value: extras[k],
                              onChange: (v: string) => setExtras((x) => ({ ...x, [k]: v })),
                              placeholder: `${EXTRA_LABEL[k][0]}: ${EXTRA_LABEL[k][1]}`,
                            }))
                          : []),
                      ]}
                    />
                    <button
                      type="button"
                      className={primaryBtn}
                      disabled={effectiveMode === "hosted" ? !canSaveHosted : !canSave}
                      data-testid="manage-save"
                      onClick={() =>
                        effectiveMode === "hosted" ? void saveHosted() : void run(
                          "update",
                          {
                            name,
                            symbol,
                            description,
                            website,
                            twitter,
                            telegram,
                            discord,
                            imageUrl: offchain?.image ?? "",
                          },
                          "Details updated",
                          { logo: imageFile },
                        )
                      }
                    >
                      {busy?.action === "update" && <Spinner size={16} className="w-4 h-4" />}
                      {label_("update", "Save changes")}
                    </button>
                  </section>
                )}

                {/* Mint more */}
                {cap?.mint && (
                  <section className={card} data-testid="manage-mint">
                    <h2 className="text-sm font-semibold">Mint more</h2>
                    <input
                      className={`${input} font-mono`}
                      inputMode="decimal"
                      placeholder="Amount"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
                      disabled={!!busy}
                      aria-label="Amount to mint"
                    />
                    {amount && rawMint === null && <p className="text-xs text-red-500">Enter a number above 0 with at most {token.decimals} decimals.</p>}
                    {mintTooBig && <p className="text-xs text-red-500">Too much: max {formatRawAmount(mintHeadroom(BigInt(token.supply)), token.decimals)} more.</p>}
                    {showRecipient ? (
                      <div>
                        <AddressInput
                          className={input}
                          placeholder="Recipient wallet or name.sns (blank = you)"
                          value={recipient}
                          onValueChange={setRecipient}
                          disabled={!!busy}
                          aria-label="Recipient wallet"
                          data-testid="manage-mint-recipient"
                        />
                        <ResolvedDomainRecipient resolution={recipientResolution} />
                        {!recipientOk && !recipientResolution.isDomain && <p className="text-xs text-red-500 mt-1">Enter a valid wallet address.</p>}
                      </div>
                    ) : (
                      <button type="button" onClick={() => setShowRecipient(true)} className="text-xs underline text-gray-500 dark:text-white/50">
                        Send to another wallet
                      </button>
                    )}
                    <button
                      type="button"
                      className={primaryBtn}
                      disabled={!canMint}
                      data-testid="manage-mint-submit"
                      onClick={() =>
                        void run(
                          "mint",
                          { amount, recipient: showRecipient && recipient.trim() ? (recipientResolution.isDomain ? recipientResolution.address : recipient.trim()) : undefined },
                          `Minted ${amount} ${md?.symbol ?? ""}`.trim(),
                          recipientResolution.isDomain ? { verifyRecipient: recipientResolution.confirmAddress } : undefined,
                        )
                      }
                    >
                      {busy?.action === "mint" && <Spinner size={16} className="w-4 h-4" />}
                      {label_("mint", "Mint")}
                    </button>
                  </section>
                )}

                {/* Burn */}
                {publicKey && (
                  <section className={card} data-testid="manage-burn">
                    <div className="flex items-center gap-2">
                      <Flame size={15} className="text-orange-500" />
                      <h2 className="flex-1 text-sm font-semibold">Burn tokens</h2>
                      <span className="text-xs text-gray-500 dark:text-white/50" data-testid="manage-burn-balance">
                        Balance: <span className="font-mono">{balance?.ui ?? "0"}</span>
                      </span>
                    </div>
                    {holdsToken ? (
                      <>
                        <input
                          className={`${input} font-mono`}
                          inputMode="decimal"
                          placeholder="Amount to burn"
                          value={burnAmount}
                          onChange={(e) => setBurnAmount(e.target.value.replace(/[^\d.,]/g, ""))}
                          disabled={!!busy}
                          aria-label="Amount to burn"
                        />
                        <div className="grid grid-cols-4 gap-2">
                          {([10, 25, 50, 100] as const).map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              disabled={!!busy}
                              data-testid={`manage-burn-${pct}`}
                              onClick={() => setBurnAmount(formatRawAmount(percentOfRaw(heldRaw, pct), token.decimals))}
                              className="rounded-xl border border-black/10 dark:border-white/15 py-2 text-xs font-semibold disabled:opacity-40"
                            >
                              {pct === 100 ? "Max" : `${pct}%`}
                            </button>
                          ))}
                        </div>
                        {burnCheck && !burnCheck.ok && <p className="text-xs text-red-500" data-testid="manage-burn-error">{burnCheck.error}</p>}
                        {balance?.frozen && <p className="text-xs text-red-500">Your token account is frozen.</p>}
                        <button
                          type="button"
                          disabled={!canBurn}
                          data-testid="manage-burn-submit"
                          onClick={() => {
                            setError(null);
                            setConfirmBurn(true);
                          }}
                          className="w-full rounded-2xl border border-red-500/40 text-red-600 dark:text-red-400 font-semibold min-h-[48px] text-sm disabled:opacity-40"
                        >
                          {label_("burn", "Burn")}
                        </button>
                      </>
                    ) : (
                      <p className="text-xs text-gray-500 dark:text-white/50" data-testid="manage-burn-zero">
                        You hold 0 of this token, so there&apos;s nothing to burn.
                      </p>
                    )}
                  </section>
                )}

                {/* Danger zone */}
                {(cap?.revokeMint || cap?.revokeFreeze || cap?.lock) && (
                  <section className="rounded-2xl border border-red-500/25" data-testid="manage-danger">
                    <button type="button" onClick={() => setShowDanger((v) => !v)} className="w-full flex items-center gap-2 px-4 py-3 text-left" aria-expanded={showDanger}>
                      <AlertTriangle size={15} className="text-red-500" />
                      <span className="flex-1 text-sm font-semibold">Danger zone · Authorities</span>
                      <ChevronDown size={16} className={`text-gray-400 transition ${showDanger ? "rotate-180" : ""}`} />
                    </button>
                    {showDanger && (
                      <div className="px-4 pb-4 space-y-3 border-t border-red-500/15 pt-3">
                        {(Object.keys(DANGER) as (keyof typeof DANGER)[])
                          .filter((k) => (k === "revokeMint" ? cap.revokeMint : k === "revokeFreeze" ? cap.revokeFreeze : cap.lock))
                          .map((k) => (
                            <div key={k} className="flex items-start gap-3">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium">{DANGER[k].title}</p>
                                <p className="text-xs text-gray-500 dark:text-white/45">{DANGER[k].desc}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setConfirming(k)}
                                disabled={!!busy}
                                data-testid={`manage-${k}`}
                                className="shrink-0 rounded-xl border border-red-500/40 text-red-600 dark:text-red-400 text-xs font-semibold px-3 py-2 disabled:opacity-40"
                              >
                                {k === "lock" ? "Lock" : "Revoke"}
                              </button>
                            </div>
                          ))}
                      </div>
                    )}
                  </section>
                )}
              </>
            ) : null}
          </div>
        </PageTransition>
      </main>

      {/* Burn confirmation */}
      {confirmBurn && token && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-0" role="dialog" aria-modal="true" data-testid="manage-burn-confirm">
          <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-zinc-900 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Flame size={18} className="text-red-500" />
              <h3 className="font-bold">
                Burn {burnCheck?.ok ? formatRawAmount(burnCheck.raw, token.decimals) : burnAmount} {sym}?
              </h3>
            </div>
            <p className="text-sm text-gray-600 dark:text-white/60">
              These tokens are destroyed and the total supply drops by the same amount. <span className="font-semibold">This can&apos;t be undone.</span>
            </p>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirmBurn(false)} disabled={!!busy} className="rounded-2xl border border-black/10 dark:border-white/15 font-semibold min-h-[48px] text-sm">
                Cancel
              </button>
              <button
                type="button"
                disabled={!!busy || !burnCheck?.ok}
                data-testid="manage-burn-confirm-submit"
                onClick={() =>
                  void run("burn", { amount: burnAmount }, `Burned ${burnCheck?.ok ? formatRawAmount(burnCheck.raw, token.decimals) : burnAmount} ${sym}`).then((ok) => {
                    if (ok) {
                      setConfirmBurn(false);
                      setBurnAmount("");
                    }
                  })
                }
                className="rounded-2xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold min-h-[48px] text-sm flex items-center justify-center gap-1.5 px-2"
              >
                {busy && <Spinner size={14} className="w-3.5 h-3.5" />}
                {busy ? STAGE_LABEL[busy.stage] : "Burn forever"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Irreversible-action confirmation */}
      {confirming && token && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-0" role="dialog" aria-modal="true" data-testid="manage-confirm">
          <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-zinc-900 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Lock size={18} className="text-red-500" />
              <h3 className="font-bold">{DANGER[confirming].title}?</h3>
            </div>
            <p className="text-sm text-gray-600 dark:text-white/60">
              {DANGER[confirming].desc} <span className="font-semibold">This can&apos;t be undone.</span>
            </p>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirming(null)} disabled={!!busy} className="rounded-2xl border border-black/10 dark:border-white/15 font-semibold min-h-[48px] text-sm">
                Cancel
              </button>
              <button
                type="button"
                disabled={!!busy}
                data-testid="manage-confirm-submit"
                onClick={() =>
                  void run(
                    confirming,
                    {},
                    confirming === "revokeMint" ? "Mint authority revoked" : confirming === "revokeFreeze" ? "Freeze authority revoked" : "Metadata locked",
                  )
                }
                className="rounded-2xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold min-h-[48px] text-sm flex items-center justify-center gap-1.5 px-2"
              >
                {busy && <Spinner size={14} className="w-3.5 h-3.5" />}
                {busy ? STAGE_LABEL[busy.stage] : DANGER[confirming].confirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
