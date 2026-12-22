"use client";

import { useState, useEffect, useCallback } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import {
  Gift,
  Check,
  AlertCircle,
  Clock,
  ExternalLink,
  LogOut,
  Wallet,
  Sparkles,
} from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { XProfileSummary, type XProfilePreview } from "@/components/x-profile-card";
import { ClaimNftPreviewCard } from "@/components/nft-gift-card";
import { isNftTokenHolding, type GiftNftItem } from "@/lib/nft-gift";
import { useWallet } from "@/lib/wallet-context";
import {
  formatXGiftAmount,
  xGiftTokenLabel,
  type XGiftPublic,
  type XSessionUser,
} from "@/lib/x-gifts";

function formatCountdown(expiresAt: number, nowSec: number): string {
  const diff = expiresAt - nowSec;
  if (diff <= 0) return "Expired";
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}d ${h}h remaining`;
  if (h > 0) return `${h}h ${m}m remaining`;
  return `${Math.max(1, m)}m remaining`;
}

function shortAddr(addr: string): string {
  return addr.length > 10 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

export default function XGiftClaimPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const giftId = (params?.id || "").trim();
  const xErr = searchParams.get("x_err");

  const { publicKey, connect } = useWallet();

  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [loading, setLoading] = useState(true);
  const [gift, setGift] = useState<XGiftPublic | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [xUser, setXUser] = useState<XSessionUser | null>(null);
  const [oauthConfigured, setOauthConfigured] = useState<boolean | null>(null);

  const [customAddr, setCustomAddr] = useState("");
  const [useCustomAddr, setUseCustomAddr] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSig, setClaimSig] = useState<string | null>(null);
  const [recipientProfile, setRecipientProfile] = useState<XProfilePreview | null>(null);
  const [nftMeta, setNftMeta] = useState<GiftNftItem | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 15_000);
    return () => clearInterval(t);
  }, []);

  const loadAll = useCallback(async () => {
    if (!giftId) return;
    setLoading(true);
    try {
      const [gRes, meRes, stRes] = await Promise.all([
        fetch(`/api/gift/x/${encodeURIComponent(giftId)}`, { cache: "no-store" }),
        fetch("/api/gift/x/me", { cache: "no-store" }),
        fetch("/api/gift/x/status", { cache: "no-store" }),
      ]);
      if (gRes.status === 404) {
        setNotFound(true);
        setGift(null);
      } else if (gRes.ok) {
        const gd = (await gRes.json()) as { gift?: XGiftPublic };
        setGift(gd.gift ?? null);
      }
      const me = (await meRes.json()) as { user?: XSessionUser | null };
      setXUser(me.user ?? null);
      const st = (await stRes.json()) as { oauthConfigured?: boolean };
      setOauthConfigured(Boolean(st.oauthConfigured));
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [giftId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Optional: show the recipient's public X avatar/display name.
  const recipientHandle = gift?.recipientHandle ?? null;
  useEffect(() => {
    if (!recipientHandle) return;
    let cancelled = false;
    fetch(`/api/gift/x/lookup?handle=${encodeURIComponent(recipientHandle)}`)
      .then((r) => r.json() as Promise<{ status?: string; profile?: XProfilePreview }>)
      .then((d) => {
        if (!cancelled && d.status === "found" && d.profile) setRecipientProfile(d.profile);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [recipientHandle]);

  const isNftGift = Boolean(
    gift?.mint &&
      isNftTokenHolding({ decimals: gift.decimals, amount: gift.amountBase }),
  );

  useEffect(() => {
    if (!gift?.mint || !isNftGift) {
      setNftMeta(null);
      return;
    }
    let cancelled = false;
    fetch(
      `/api/gift/nft-meta?mint=${encodeURIComponent(gift.mint)}&network=${encodeURIComponent(gift.network)}`,
      { cache: "no-store" },
    )
      .then((r) => (r.ok ? (r.json() as Promise<{ ok?: boolean; nft?: GiftNftItem }>) : null))
      .then((j) => {
        if (!cancelled && j?.ok && j.nft) setNftMeta(j.nft);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [gift?.mint, gift?.network, isNftGift]);

  const handleSwitchX = async () => {
    await fetch("/api/auth/x/logout", { method: "POST" }).catch(() => {});
    if (oauthConfigured) {
      window.location.href = `/api/auth/x/start?gift=${encodeURIComponent(giftId)}`;
    } else {
      setXUser(null);
    }
  };

  const handleClaim = async (destination: string) => {
    setClaimError(null);
    try {
      new PublicKey(destination.trim());
    } catch {
      setClaimError("Enter a valid Solana wallet address");
      return;
    }

    setClaiming(true);
    try {
      const res = await fetch("/api/gift/x/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ giftId, destination: destination.trim() }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        signature?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.signature) {
        throw new Error(data.error || "Could not claim gift");
      }
      setClaimSig(data.signature);
      await loadAll();
      const { toast } = await import("@/lib/toast");
      toast.success("Gift claimed!");
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : "Could not claim gift");
    } finally {
      setClaiming(false);
    }
  };

  const isExpired = gift ? gift.status === "funded" && nowSec >= gift.expiresAt : false;
  const handleMatches =
    gift && xUser
      ? gift.recipientXId
        ? xUser.xId === gift.recipientXId
        : xUser.username.toLowerCase() === gift.recipientHandle.toLowerCase()
      : false;

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-lg mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
        {loading ? (
          <div className="rounded-3xl border border-gray-200 dark:border-white/10 p-10 flex flex-col items-center gap-3 text-sm text-gray-500">
            <Spinner />
            <span>Loading gift…</span>
          </div>
        ) : notFound || !gift ? (
          <div className="rounded-3xl border border-gray-200 dark:border-white/10 p-8 text-center space-y-4">
            <Gift className="h-10 w-10 mx-auto text-gray-400" />
            <h1 className="text-xl font-bold">Gift not found</h1>
            <p className="text-sm text-gray-500 dark:text-white/50">
              This X gift link doesn&apos;t exist or may have been mistyped.
            </p>
            <Link
              href="/gift?mode=x"
              className="inline-flex rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-black px-5 py-2.5 text-sm font-semibold"
            >
              Send an @X gift
            </Link>
          </div>
        ) : (
          <div className="rounded-3xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03] p-6 sm:p-7 space-y-6">
            {/* Gift header */}
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300 px-3 py-1 text-xs font-semibold border border-violet-500/25">
                <Gift className="h-3.5 w-3.5" />
                {isNftGift ? "X NFT Gift" : "X Gift"} for @{gift.recipientHandle}
              </div>
              {isNftGift && gift.mint ? (
                <div className="pt-2">
                  <ClaimNftPreviewCard
                    nft={{
                      mint: gift.mint,
                      name: nftMeta?.name || xGiftTokenLabel(gift.token, gift.mint),
                      image: nftMeta?.image,
                      collection: nftMeta?.collection,
                      kind: nftMeta?.kind || "spl",
                    }}
                  />
                </div>
              ) : (
                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
                  {formatXGiftAmount(gift.amountBase, gift.decimals)}{" "}
                  {xGiftTokenLabel(gift.token, gift.mint)}
                </h1>
              )}
              {recipientProfile && (
                <div className="flex justify-center pt-1">
                  <XProfileSummary profile={recipientProfile} size={36} />
                </div>
              )}
              <p className="text-xs text-gray-500 dark:text-white/50">
                From {shortAddr(gift.sender)} ·{" "}
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 inline" />
                  {formatCountdown(gift.expiresAt, nowSec)}
                </span>
              </p>
            </div>

            {gift.message && (
              <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/40 px-4 py-3 text-center text-sm italic text-gray-700 dark:text-white/80">
                “{gift.message}”
              </div>
            )}

            {xErr && (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
                {xErr === "cancelled"
                  ? "X sign-in was cancelled. Try again when ready."
                  : xErr === "not_configured"
                    ? "X sign-in is being finalized on sol.new."
                    : "X sign-in could not be completed. Please try again."}
              </div>
            )}

            {/* Final states */}
            {gift.status === "claimed" || claimSig ? (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-center space-y-3">
                <div className="h-10 w-10 rounded-full bg-emerald-500/20 text-emerald-500 mx-auto flex items-center justify-center">
                  <Check className="h-5 w-5" />
                </div>
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Gift claimed!
                </div>
                {gift.claimedBy && (
                  <p className="text-xs text-gray-600 dark:text-white/60">
                    Sent to {shortAddr(gift.claimedBy)}
                  </p>
                )}
                {(claimSig || gift.claimSig) && (
                  <a
                    href={`https://solscan.io/tx/${claimSig || gift.claimSig}${gift.network === "devnet" ? "?cluster=devnet" : ""}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium underline text-emerald-700 dark:text-emerald-300"
                  >
                    View transaction on Solscan
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            ) : gift.status === "refunded" ? (
              <div className="rounded-2xl border border-gray-300 dark:border-white/15 bg-gray-100 dark:bg-white/5 p-5 text-center space-y-2">
                <div className="font-semibold">Gift refunded</div>
                <p className="text-xs text-gray-500 dark:text-white/50">
                  This gift expired unclaimed and was returned to the sender.
                </p>
              </div>
            ) : gift.status === "awaiting_funding" ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-center space-y-2">
                <div className="font-semibold text-amber-800 dark:text-amber-200">
                  Awaiting funding
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  The sender hasn&apos;t finished funding this gift yet. Refresh in a moment.
                </p>
              </div>
            ) : isExpired ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-center space-y-2">
                <div className="font-semibold text-amber-800 dark:text-amber-200">
                  This gift has expired
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  The claim window closed. The sender can refund it from{" "}
                  <Link href="/gift/x" className="underline font-medium">
                    sol.new/gift/x
                  </Link>
                  .
                </p>
              </div>
            ) : oauthConfigured === false ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <p>
                  X sign-in is being finalized on sol.new. Once activated, @{gift.recipientHandle}{" "}
                  will be able to sign in with X here and claim this gift in one tap.
                </p>
              </div>
            ) : !xUser ? (
              <div className="space-y-3">
                <a
                  href={`/api/auth/x/start?gift=${encodeURIComponent(gift.id)}`}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-black dark:bg-white text-white dark:text-black px-5 py-3.5 text-sm font-semibold hover:opacity-90"
                >
                  Sign in with X to claim
                </a>
                <p className="text-center text-xs text-gray-500 dark:text-white/50">
                  Read-only X check to verify you own @{gift.recipientHandle}. No posting permissions.
                </p>
              </div>
            ) : !handleMatches ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 space-y-3 text-center">
                <div className="text-sm font-semibold text-amber-800 dark:text-amber-200">
                  Signed in as @{xUser.username}, but this gift is for @{gift.recipientHandle}
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Switch to @{gift.recipientHandle} on X to claim this gift.
                </p>
                <button
                  type="button"
                  onClick={handleSwitchX}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-black dark:bg-white text-white dark:text-black px-4 py-2 text-xs font-semibold hover:opacity-90"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Switch X account
                </button>
              </div>
            ) : (
              /* Verified matching @handle! */
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-2.5 text-xs">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5" />
                    Verified as @{xUser.username}
                  </span>
                  <button
                    type="button"
                    onClick={handleSwitchX}
                    className="text-gray-500 dark:text-white/50 hover:underline"
                  >
                    Switch
                  </button>
                </div>

                {claimError && (
                  <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-300">
                    {claimError}
                  </div>
                )}

                {!useCustomAddr ? (
                  <div className="space-y-2.5">
                    {publicKey ? (
                      <button
                        type="button"
                        disabled={claiming}
                        onClick={() => handleClaim(publicKey)}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-purple-600 hover:bg-purple-500 text-white px-5 py-3.5 text-sm font-semibold disabled:opacity-50"
                      >
                        {claiming ? <Spinner /> : <Sparkles className="h-4 w-4" />}
                        {claiming
                          ? "Claiming on Solana…"
                          : isNftGift
                            ? `Claim NFT to my wallet (${shortAddr(publicKey)})`
                            : `Claim to my sol.new wallet (${shortAddr(publicKey)})`}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => connect({ createNew: true })}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-purple-600 hover:bg-purple-500 text-white px-5 py-3.5 text-sm font-semibold"
                        >
                          <Wallet className="h-4 w-4" />
                          Create Face ID wallet &amp; claim
                        </button>
                        <button
                          type="button"
                          onClick={() => connect()}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-gray-200 dark:border-white/15 bg-white dark:bg-white/5 px-4 py-2.5 text-xs font-semibold hover:bg-gray-100 dark:hover:bg-white/10"
                        >
                          Unlock existing sol.new wallet
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setUseCustomAddr(true)}
                      className="w-full text-center text-xs text-gray-500 dark:text-white/50 hover:text-gray-900 dark:hover:text-white underline py-1"
                    >
                      Or paste any Solana address
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      value={customAddr}
                      onChange={(e) => setCustomAddr(e.target.value)}
                      placeholder="Paste Solana wallet address…"
                      disabled={claiming}
                      className="w-full rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/50 px-4 py-3 text-sm font-mono outline-none focus:border-purple-500"
                    />
                    <button
                      type="button"
                      disabled={claiming || !customAddr.trim()}
                      onClick={() => handleClaim(customAddr)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-purple-600 hover:bg-purple-500 text-white px-5 py-3.5 text-sm font-semibold disabled:opacity-50"
                    >
                      {claiming ? <Spinner /> : <Check className="h-4 w-4" />}
                      {claiming ? "Claiming on Solana…" : "Claim to this address"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseCustomAddr(false)}
                      className="w-full text-center text-xs text-gray-500 dark:text-white/50 hover:underline py-1"
                    >
                      Back to Face ID wallet
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-gray-200 dark:border-white/10 flex items-center justify-between text-xs text-gray-500 dark:text-white/50">
              <Link href="/gift/x" className="hover:underline">
                All X gifts
              </Link>
              <Link href="/gift?mode=x" className="hover:underline">
                Send an @X gift →
              </Link>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
