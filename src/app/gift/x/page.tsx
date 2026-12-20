"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import {
  Gift,
  LogOut,
  Undo2,
  Copy,
  Check,
  ExternalLink,
  AlertCircle,
  Clock,
  ArrowRight,
} from "lucide-react";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { broadcastSignedTx } from "@/lib/broadcast-tx";
import { signV1TransactionWithKeypair } from "@/lib/x-gifts";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import { signWalletAuthWithPasskey } from "@/lib/wallet-auth-client";
import { walletAuthHeaders } from "@/lib/wallet-auth";
import {
  formatXGiftAmount,
  xGiftTokenLabel,
  type XGiftPublic,
  type XSessionUser,
} from "@/lib/x-gifts";

function formatRemaining(expiresAt: number, nowSec: number): string {
  const diff = expiresAt - nowSec;
  if (diff <= 0) return "Expired";
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${Math.max(1, m)}m left`;
}

function StatusBadge({ gift, nowSec }: { gift: XGiftPublic; nowSec: number }) {
  const expired = gift.status === "funded" && nowSec >= gift.expiresAt;
  if (gift.status === "claimed") {
    return (
      <span className="rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 px-2.5 py-0.5 text-xs font-semibold">
        Claimed
      </span>
    );
  }
  if (gift.status === "refunded") {
    return (
      <span className="rounded-full bg-gray-500/15 text-gray-600 dark:text-white/60 px-2.5 py-0.5 text-xs font-semibold">
        Refunded
      </span>
    );
  }
  if (expired) {
    return (
      <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 px-2.5 py-0.5 text-xs font-semibold">
        Expired · Refundable
      </span>
    );
  }
  if (gift.status === "funded") {
    return (
      <span className="rounded-full bg-purple-500/15 text-purple-600 dark:text-purple-300 px-2.5 py-0.5 text-xs font-semibold">
        Ready to claim
      </span>
    );
  }
  return (
    <span className="rounded-full bg-gray-500/15 text-gray-500 dark:text-white/50 px-2.5 py-0.5 text-xs font-semibold">
      {gift.status.replace("_", " ")}
    </span>
  );
}

export default function XGiftsHubPage() {
  const { publicKey, walletKind } = useWallet();
  const { rpc, rotateMainnetRpc } = useNetwork();
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [oauthConfigured, setOauthConfigured] = useState<boolean | null>(null);
  const [xUser, setXUser] = useState<XSessionUser | null>(null);
  const [pendingGifts, setPendingGifts] = useState<XGiftPublic[]>([]);
  const [sentGifts, setSentGifts] = useState<XGiftPublic[]>([]);
  const [loadingMe, setLoadingMe] = useState(true);
  const [loadingSent, setLoadingSent] = useState(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [fundingId, setFundingId] = useState<string | null>(null);
  const [refundErr, setRefundErr] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 15_000);
    return () => clearInterval(t);
  }, []);

  const loadMe = useCallback(async () => {
    setLoadingMe(true);
    try {
      const [statusRes, meRes] = await Promise.all([
        fetch("/api/gift/x/status", { cache: "no-store" }),
        fetch("/api/gift/x/me", { cache: "no-store" }),
      ]);
      const st = (await statusRes.json()) as { oauthConfigured?: boolean };
      setOauthConfigured(Boolean(st.oauthConfigured));
      const me = (await meRes.json()) as {
        user?: XSessionUser | null;
        pendingGifts?: XGiftPublic[];
      };
      setXUser(me.user ?? null);
      setPendingGifts(me.pendingGifts ?? []);
    } catch {
      /* ignore */
    } finally {
      setLoadingMe(false);
    }
  }, []);

  const loadSent = useCallback(async () => {
    if (!publicKey) {
      setSentGifts([]);
      return;
    }
    setLoadingSent(true);
    try {
      const r = await fetch(`/api/gift/x/sent?sender=${encodeURIComponent(publicKey)}`, {
        cache: "no-store",
      });
      const d = (await r.json()) as { gifts?: XGiftPublic[] };
      setSentGifts(d.gifts ?? []);
    } catch {
      /* ignore */
    } finally {
      setLoadingSent(false);
    }
  }, [publicKey]);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  useEffect(() => {
    loadSent();
  }, [loadSent]);

  const handleLogoutX = async () => {
    await fetch("/api/auth/x/logout", { method: "POST" }).catch(() => {});
    setXUser(null);
    setPendingGifts([]);
  };

  const handleRefund = async (gift: XGiftPublic) => {
    if (!publicKey) return;
    setRefundErr(null);
    setRefundingId(gift.id);
    try {
      const proof = await signWalletAuthWithPasskey("x-gift-refund", gift.id, publicKey);
      const res = await fetch("/api/gift/x/refund", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...walletAuthHeaders(proof),
        },
        body: JSON.stringify({ giftId: gift.id }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not refund gift");
      }
      await loadSent();
      const { toast } = await import("@/lib/toast");
      toast.success("Gift refunded back to your wallet");
    } catch (e) {
      setRefundErr(e instanceof Error ? e.message : "Could not refund gift");
    } finally {
      setRefundingId(null);
    }
  };

  const handleCancel = async (gift: XGiftPublic) => {
    if (!publicKey) return;
    setRefundErr(null);
    setCancelingId(gift.id);
    try {
      const proof = await signWalletAuthWithPasskey("x-gift-cancel", gift.id, publicKey);
      const res = await fetch("/api/gift/x/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...walletAuthHeaders(proof) },
        body: JSON.stringify({ giftId: gift.id, senderWallet: publicKey }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; fundedOnChain?: boolean };
      if (data.fundedOnChain) {
        await loadSent();
        throw new Error(data.error || "Funds already arrived on-chain for this gift — refresh to manage it.");
      }
      if (!res.ok || !data.ok) throw new Error(data.error || "Could not cancel gift");
      setSentGifts((prev) => prev.filter((g) => g.id !== gift.id));
      const { toast } = await import("@/lib/toast");
      toast.success("Unfunded gift canceled");
    } catch (e) {
      setRefundErr(e instanceof Error ? e.message : "Could not cancel gift");
    } finally {
      setCancelingId(null);
    }
  };

  const handleCompleteFunding = async (gift: XGiftPublic) => {
    if (!publicKey) return;
    setRefundErr(null);
    setFundingId(gift.id);
    try {
      // If funds already arrived (e.g. confirmation lagged earlier), just confirm.
      const pre = await fetch("/api/gift/x/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: gift.id }),
      });
      let signature: string | null = null;
      if (!pre.ok) {
        const proof = await signWalletAuthWithPasskey("x-gift-fund", gift.id, publicKey);
        const txRes = await fetch("/api/gift/x/fund-tx", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...walletAuthHeaders(proof) },
          body: JSON.stringify({ giftId: gift.id }),
        });
        const built = (await txRes.json()) as {
          ok?: boolean; error?: string; tx?: string; legacyTx?: string; blockhash?: string;
        };
        if (!txRes.ok || !built.ok || !built.tx) {
          throw new Error(built.error || "Could not build the funding transaction");
        }
        if (walletKind === "external" && built.legacyTx) {
          const { signTransactionWithInjected } = await import("@/lib/external-wallet");
          const legacy = Transaction.from(Buffer.from(built.legacyTx, "base64"));
          legacy.feePayer = new PublicKey(publicKey);
          if (built.blockhash) legacy.recentBlockhash = built.blockhash;
          const signed = await signTransactionWithInjected(legacy);
          const raw =
            typeof (signed as Transaction).serialize === "function"
              ? (signed as Transaction).serialize({ requireAllSignatures: true })
              : (signed as unknown as Uint8Array);
          signature = await broadcastSignedTx(raw, { rpc, rotateMainnetRpc });
        } else {
          const { keypair } = await getPasskeyKeypair(publicKey);
          if (keypair.publicKey.toBase58() !== publicKey) {
            throw new Error("That passkey belongs to a different wallet.");
          }
          const signedV1 = signV1TransactionWithKeypair(
            Uint8Array.from(Buffer.from(built.tx, "base64")),
            keypair.secretKey,
            keypair.publicKey.toBase58(),
          );
          signature = await broadcastSignedTx(signedV1, { rpc, rotateMainnetRpc });
        }
        const connection = new Connection(rpc, "confirmed");
        for (let i = 0; i < 25; i++) {
          const st = await connection.getSignatureStatuses([signature]);
          const s = st.value[0];
          if (s?.err) {
            throw new Error(
              `Funding transaction failed on-chain (${typeof s.err === "string" ? s.err : JSON.stringify(s.err)}). No funds left your wallet.`,
            );
          }
          if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") break;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      let confirmed = pre.ok;
      for (let attempt = 0; !confirmed && attempt < 8; attempt++) {
        const cRes = await fetch("/api/gift/x/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: gift.id, fundingSig: signature ?? undefined }),
        });
        if (cRes.ok) { confirmed = true; break; }
        await new Promise((r) => setTimeout(r, 1500));
      }
      await loadSent();
      const { toast } = await import("@/lib/toast");
      if (confirmed) toast.success(`Gift to @${gift.recipientHandle} is funded — claim link is ready`);
      else toast.error("Funding sent, but confirmation is still pending. Refresh in a moment.");
    } catch (e) {
      setRefundErr(e instanceof Error ? e.message : "Could not complete funding");
    } finally {
      setFundingId(null);
    }
  };

  const copyClaimLink = async (id: string) => {
    const url = `${window.location.origin}/gift/x/${id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-8 pb-24">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2.5">
              <Gift className="h-7 w-7 text-pink-500" />
              X (@handle) Gifts
            </h1>
            <p className="text-sm text-gray-500 dark:text-white/50">
              Claim incoming gifts with X, or track &amp; refund gifts you&apos;ve sent.
            </p>
          </div>
          <Link
            href="/gift?mode=x"
            className="inline-flex items-center gap-1.5 rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-black px-4 py-2.5 text-sm font-semibold hover:opacity-90"
          >
            Send @X gift
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {/* Incoming gifts for signed-in X account */}
        <section className="rounded-3xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Gifts for your X account</h2>
              <p className="text-xs text-gray-500 dark:text-white/50">
                Sign in with X (read-only profile check) to see pending gifts.
              </p>
            </div>
            {xUser && (
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">@{xUser.username}</span>
                <button
                  type="button"
                  onClick={handleLogoutX}
                  className="inline-flex items-center gap-1 rounded-xl border border-gray-200 dark:border-white/15 px-2.5 py-1.5 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/10"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </div>
            )}
          </div>

          {oauthConfigured === false && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <p>
                X sign-in is being finalized on sol.new and will turn on automatically once X
                OAuth credentials are added.
              </p>
            </div>
          )}

          {loadingMe ? (
            <div className="flex items-center gap-2 text-sm text-gray-500 py-4">
              <Spinner /> Loading…
            </div>
          ) : !xUser ? (
            <div className="pt-1">
              {oauthConfigured ? (
                <a
                  href="/api/auth/x/start"
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-black dark:bg-white text-white dark:text-black px-5 py-3 text-sm font-semibold hover:opacity-90"
                >
                  Sign in with X
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gray-200 dark:bg-white/10 text-gray-500 dark:text-white/40 px-5 py-3 text-sm font-semibold cursor-not-allowed"
                >
                  Sign in with X (activating soon)
                </button>
              )}
            </div>
          ) : pendingGifts.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-white/50 py-2">
              No unclaimed gifts waiting for @{xUser.username} right now.
            </p>
          ) : (
            <div className="space-y-2.5">
              {pendingGifts.map((g) => (
                <div
                  key={g.id}
                  className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/40 p-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-base">
                      {formatXGiftAmount(g.amountBase, g.decimals)}{" "}
                      {xGiftTokenLabel(g.token, g.mint)}
                    </div>
                    {g.message && (
                      <p className="text-xs text-gray-500 dark:text-white/60 truncate">
                        “{g.message}”
                      </p>
                    )}
                    <p className="text-xs text-gray-400 dark:text-white/40 mt-0.5 flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatRemaining(g.expiresAt, nowSec)}
                    </p>
                  </div>
                  <Link
                    href={`/gift/x/${g.id}`}
                    className="shrink-0 rounded-xl bg-purple-600 text-white px-4 py-2 text-xs font-semibold hover:bg-purple-500"
                  >
                    Claim
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Sent gifts for connected wallet */}
        <section className="rounded-3xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03] p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold">X gifts you sent</h2>
            <p className="text-xs text-gray-500 dark:text-white/50">
              Unclaimed gifts unlock for a 1-tap refund back to your wallet once they expire.
            </p>
          </div>

          {refundErr && (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-300">
              {refundErr}
            </div>
          )}

          {!publicKey ? (
            <p className="text-sm text-gray-500 dark:text-white/50">
              Connect your sol.new wallet to see gifts you&apos;ve sent and refund expired ones.
            </p>
          ) : loadingSent ? (
            <div className="flex items-center gap-2 text-sm text-gray-500 py-4">
              <Spinner /> Loading sent gifts…
            </div>
          ) : sentGifts.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-white/50">
              You haven&apos;t sent any @X handle gifts from this wallet yet.
            </p>
          ) : (
            <div className="space-y-3">
              {sentGifts.map((g) => {
                const canRefund = g.status === "funded" && nowSec >= g.expiresAt;
                const awaiting = g.status === "awaiting_funding";
                return (
                  <div
                    key={g.id}
                    className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/40 p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">
                          {formatXGiftAmount(g.amountBase, g.decimals)}{" "}
                          {xGiftTokenLabel(g.token, g.mint)} → @{g.recipientHandle}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-white/50 flex items-center gap-2 mt-0.5">
                          <Clock className="h-3 w-3" />
                          <span>{formatRemaining(g.expiresAt, nowSec)}</span>
                        </div>
                      </div>
                      <StatusBadge gift={g} nowSec={nowSec} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => copyClaimLink(g.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-gray-200 dark:border-white/15 px-3 py-1.5 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/10"
                      >
                        {copiedId === g.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === g.id ? "Copied" : "Copy link"}
                      </button>

                      <Link
                        href={`/gift/x/${g.id}`}
                        className="inline-flex items-center gap-1 rounded-xl border border-gray-200 dark:border-white/15 px-3 py-1.5 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/10"
                      >
                        View
                        <ExternalLink className="h-3 w-3" />
                      </Link>

                      {awaiting && (
                        <>
                          <button
                            type="button"
                            disabled={fundingId === g.id || cancelingId === g.id}
                            onClick={() => handleCompleteFunding(g)}
                            className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-purple-600 text-white px-3.5 py-1.5 text-xs font-semibold hover:bg-purple-500 disabled:opacity-50"
                          >
                            {fundingId === g.id && <Spinner />}
                            Complete funding
                          </button>
                          <button
                            type="button"
                            disabled={fundingId === g.id || cancelingId === g.id}
                            onClick={() => handleCancel(g)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 text-red-600 dark:text-red-400 px-3.5 py-1.5 text-xs font-semibold hover:bg-red-500/10 disabled:opacity-50"
                          >
                            {cancelingId === g.id && <Spinner />}
                            Cancel
                          </button>
                        </>
                      )}
                      {canRefund && (
                        <button
                          type="button"
                          disabled={refundingId === g.id}
                          onClick={() => handleRefund(g)}
                          className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-amber-500 text-black px-3.5 py-1.5 text-xs font-semibold hover:bg-amber-400 disabled:opacity-50"
                        >
                          {refundingId === g.id ? (
                            <Spinner />
                          ) : (
                            <Undo2 className="h-3.5 w-3.5" />
                          )}
                          Refund to wallet
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
