"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink, Clock, AlertCircle, Send, ChevronDown } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { SlideToSend } from "@/components/slide-to-send";
import { TokenIcon, AmountUsdHint, TokenMetaRow } from "@/components/token-meta";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { useDefaultToken } from "@/lib/currency-pref";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { broadcastSignedTx } from "@/lib/broadcast-tx";
import { signWalletAuthWithPasskey } from "@/lib/wallet-auth-client";
import { walletAuthHeaders } from "@/lib/wallet-auth";
import {
  CLAIM_FEE_LAMPORTS,
  PNFT_GIFT_FUND_LAMPORTS,
  SPL_GIFT_FUND_LAMPORTS,
  isNativeGiftToken,
  type GiftToken,
} from "@/lib/gift-link";
import { SelectedNftGiftCard } from "@/components/nft-gift-card";
import { NftGiftPickerGrid } from "@/components/nft-gift-picker";
import type { GiftNftItem } from "@/lib/nft-gift";
import {
  fetchWalletTokens,
  formatTokenUi,
  formatAmountInput,
  type WalletToken,
} from "@/lib/wallet-tokens";
import {
  formatWithThousandsCommas,
  normalizeXHandle,
  parseXHandleInput,
  signV1TransactionWithKeypair,
  X_GIFT_DEFAULT_EXPIRY_SEC,
} from "@/lib/x-gifts";
import { SHEET_BACKDROP, SHEET_BODY, SHEET_PANEL } from "@/lib/sheet";
import { Connection, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { XHandleLookupStatus, XProfileSummary, type XLookupState } from "@/components/x-profile-card";

const EXPIRY_OPTIONS = [
  { label: "1 hour", value: 3_600 },
  { label: "24 hours", value: 86_400 },
  { label: "7 days", value: 604_800 },
  { label: "30 days", value: 2_592_000 },
] as const;

const PRESETS_SOL = ["0.05", "0.1", "0.5", "1"];
const PRESETS_USDC = ["5", "10", "20", "50"];
const SPL_GIFT_SENDER_LAMPORTS = SPL_GIFT_FUND_LAMPORTS + 2_100_000;

type Status = "idle" | "auth" | "sending" | "confirming" | "done" | "error";

/** If the typed/pasted value is an X/Twitter URL, reduce it to just the username. */
function cleanHandleInput(value: string): string {
  const parsed = parseXHandleInput(value);
  return parsed.fromUrl && parsed.handle ? parsed.handle : value;
}

export function XGiftSender() {
  const [defaultToken] = useDefaultToken();
  const { publicKey, walletLabel, balance, refreshBalance, walletKind } = useWallet();
  const { network, rpc, rotateMainnetRpc } = useNetwork();

  const [handleInput, setHandleInput] = useState("");
  const [expirySec, setExpirySec] = useState<number>(X_GIFT_DEFAULT_EXPIRY_SEC);
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [holdings, setHoldings] = useState<WalletToken[]>([]);
  const [selected, setSelected] = useState<WalletToken | null>(null);
  const [selectedNft, setSelectedNft] = useState<GiftNftItem | null>(null);
  const [pickerTab, setPickerTab] = useState<"tokens" | "nfts">("tokens");
  const [pickerOpen, setPickerOpen] = useState(false);

  const [oauthConfigured, setOauthConfigured] = useState<boolean | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [createdGift, setCreatedGift] = useState<{
    id: string;
    recipientHandle: string;
    claimUrl: string;
    amountLabel: string;
    fundingSig: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const token: GiftToken = selectedNft
    ? selectedNft.mint
    : selected
      ? selected.isNativeSol
        ? "SOL"
        : selected.symbol === "USDC"
          ? "USDC"
          : selected.mint
      : defaultToken === "USDC"
        ? "USDC"
        : "SOL";
  const tokenSymbol = selectedNft
    ? selectedNft.name
    : selected?.symbol || (token === "USDC" ? "USDC" : "SOL");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/gift/x/status", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ oauthConfigured?: boolean }>)
      .then((d) => {
        if (!cancelled) setOauthConfigured(Boolean(d.oauthConfigured));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchWalletTokens(new Connection(rpc, "confirmed"), publicKey);
        if (cancelled) return;
        const solBal = balance ?? 0;
        const hasSol = list.some((t) => t.isNativeSol);
        const merged = [...list];
        if (!hasSol) {
          merged.unshift({
            mint: "So11111111111111111111111111111111111111112",
            symbol: "SOL",
            name: "Solana",
            decimals: 9,
            uiAmount: solBal,
            amount: String(Math.round(solBal * 1e9)),
            isNativeSol: true,
            programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            priceUsd: null,
            valueUsd: null,
          });
        }
        setHoldings(merged);
        setSelected((prev) => {
          if (prev) {
            const again = merged.find((t) => t.mint === prev.mint);
            if (again) return again;
          }
          if (defaultToken === "USDC") {
            return merged.find((t) => t.symbol === "USDC") || merged[0] || null;
          }
          return merged[0] || null;
        });
      } catch {
        if (!cancelled) setHoldings([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [publicKey, rpc, balance, defaultToken]);

  const normalizedHandle = normalizeXHandle(handleInput);

  const [lookup, setLookup] = useState<XLookupState>({ kind: "idle" });
  const lookupSeq = useRef(0);

  // Debounced live X handle lookup (~350ms) while typing/pasting.
  useEffect(() => {
    const seq = ++lookupSeq.current;
    if (!normalizedHandle) {
      setLookup({ kind: "idle" });
      return;
    }
    setLookup({ kind: "loading", handle: normalizedHandle });
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/gift/x/lookup?handle=${encodeURIComponent(normalizedHandle)}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as {
          status?: "found" | "not_found" | "unavailable" | "invalid";
          profile?: import("@/components/x-profile-card").XProfilePreview;
        };
        if (seq !== lookupSeq.current) return;
        if (res.ok && data.status === "found" && data.profile) {
          setLookup({ kind: "found", handle: normalizedHandle, profile: data.profile });
          // Normalize to the exact casing X uses (only if the user hasn't kept typing).
          const exact = data.profile.screenName;
          if (exact && exact !== normalizedHandle) {
            setHandleInput((prev) =>
              prev.replace(/^@+/, "").trim().toLowerCase() === normalizedHandle ? exact : prev,
            );
          }
        } else if (res.ok && data.status === "not_found") {
          setLookup({ kind: "not_found", handle: normalizedHandle });
        } else {
          setLookup({ kind: "unavailable", handle: normalizedHandle });
        }
      } catch {
        if (seq === lookupSeq.current) setLookup({ kind: "unavailable", handle: normalizedHandle });
      }
    }, 350);
    return () => clearTimeout(t);
  }, [normalizedHandle]);
  const parsedAmount = selectedNft ? 1 : Number(amount);
  const busy = status === "auth" || status === "sending" || status === "confirming";

  const handleSend = async () => {
    if (!publicKey || (!selected && !selectedNft)) return;
    setError(null);

    if (!normalizedHandle) {
      setError("Enter a valid @X handle (1–15 letters, numbers, or underscores)");
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError("Enter an amount greater than 0");
      return;
    }

    const balanceLamports = Math.round((balance ?? 0) * LAMPORTS_PER_SOL);
    if (selectedNft) {
      const isCoreOrCnft =
        selectedNft.kind === "core" || selectedNft.kind === "cnft";
      const minSol = selectedNft.isPnft
        ? PNFT_GIFT_FUND_LAMPORTS + 4_000_000
        : isCoreOrCnft
          ? 1_000_000
          : SPL_GIFT_SENDER_LAMPORTS + CLAIM_FEE_LAMPORTS;
      if (balanceLamports < minSol) {
        setError(
          selectedNft.isPnft
            ? "pNFT gifts need ~0.02 SOL for refundable rent and network fees"
            : isCoreOrCnft
              ? "Core / cNFT gifts need ~0.001 SOL for network fees"
              : "NFT gifts need ~0.005 SOL for network rent and fees",
        );
        return;
      }
    } else if (selected?.isNativeSol) {
      const amountBase = Math.round(parsedAmount * LAMPORTS_PER_SOL);
      if (amountBase + CLAIM_FEE_LAMPORTS * 2 + 5_000 > balanceLamports) {
        setError(`Not enough SOL. Need gift amount + ~0.003 SOL for fees.`);
        return;
      }
    } else if (selected) {
      if (parsedAmount > selected.uiAmount + 1e-12) {
        setError(
          `Not enough ${selected.symbol}. You have ${formatWithThousandsCommas(formatTokenUi(selected.uiAmount, selected.decimals))}`,
        );
        return;
      }
      if (balanceLamports < SPL_GIFT_SENDER_LAMPORTS + CLAIM_FEE_LAMPORTS) {
        setError("Token gifts need ~0.005 SOL for network rent and fees");
        return;
      }
    }

    let draftId: string | null = null;
    let broadcastStarted = false;
    let landedOk = false;
    try {
      setStatus("auth");

      // 1. Sign wallet auth proof + get passkey keypair if passkey wallet
      const authProof = await signWalletAuthWithPasskey(
        "x-gift-create",
        normalizedHandle,
        publicKey,
      );

      let passkeyKeypair: import("@solana/web3.js").Keypair | null = null;
      if (walletKind !== "external") {
        const { keypair } = await getPasskeyKeypair(publicKey);
        if (keypair.publicKey.toBase58() !== publicKey) {
          throw new Error(
            `That passkey belongs to a different wallet than ${walletLabel || publicKey.slice(0, 6)}.`,
          );
        }
        passkeyKeypair = keypair;
      }

      setStatus("sending");

      // 2. Create escrow + unsigned Solana v1 funding tx on server
      const createRes = await fetch("/api/gift/x/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...walletAuthHeaders(authProof),
        },
        body: JSON.stringify({
          sender: publicKey,
          recipientHandle: normalizedHandle,
          expirySec,
          amount: parsedAmount,
          token,
          programId: selectedNft ? selectedNft.programId : undefined,
          symbol: selectedNft ? selectedNft.name.slice(0, 16) : selected!.symbol,
          network,
          message: message.trim() || undefined,
        }),
      });
      const created = (await createRes.json()) as {
        ok?: boolean;
        error?: string;
        id?: string;
        tx?: string;
        legacyTx?: string;
        blockhash?: string;
        claimUrl?: string;
      };
      if (!createRes.ok || !created.ok || !created.id || !created.tx || !created.claimUrl) {
        throw new Error(created.error || "Could not create X gift");
      }
      draftId = created.id;

      // 3. Sign & broadcast: Solana v1 tx for passkey wallets, legacy fallback for external wallets
      let signature: string;
      if (walletKind === "external" && created.legacyTx) {
        const { signTransactionWithInjected } = await import("@/lib/external-wallet");
        const legacy = Transaction.from(Buffer.from(created.legacyTx, "base64"));
        legacy.feePayer = new PublicKey(publicKey);
        if (created.blockhash) legacy.recentBlockhash = created.blockhash;
        const signed = await signTransactionWithInjected(legacy);
        const raw =
          typeof (signed as Transaction).serialize === "function"
            ? (signed as Transaction).serialize({ requireAllSignatures: true })
            : (signed as unknown as Uint8Array);
        signature = await broadcastSignedTx(raw, { rpc, rotateMainnetRpc });
      } else {
        if (!passkeyKeypair) throw new Error("Passkey wallet required to sign");
        const unsignedV1 = Uint8Array.from(Buffer.from(created.tx, "base64"));
        const signedV1 = signV1TransactionWithKeypair(
          unsignedV1,
          passkeyKeypair.secretKey,
          passkeyKeypair.publicKey.toBase58(),
        );
        signature = await broadcastSignedTx(signedV1, { rpc, rotateMainnetRpc });
      }

      // 4. Wait for confirmation & confirm gift on server
      broadcastStarted = true;
      setStatus("confirming");
      const connection = new Connection(rpc, "confirmed");
      for (let i = 0; i < 20; i++) {
        const st = await connection.getSignatureStatuses([signature]);
        const s = st.value[0];
        if (s?.err)
          throw new Error(
            `Funding transaction failed on-chain (${typeof s.err === "string" ? s.err : JSON.stringify(s.err)}). No funds left your wallet.`,
          );
        if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") {
          landedOk = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }

      // Confirm escrow balance on backend (retry briefly for RPC propagation)
      let confirmed = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        const cRes = await fetch("/api/gift/x/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: created.id, fundingSig: signature }),
        });
        if (cRes.ok) {
          confirmed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      if (!confirmed) {
        throw new Error("Transaction sent, but confirmation timed out. Check /gift/x in a moment.");
      }

      const amountLabel = selectedNft
        ? `1 ${selectedNft.name}`
        : token === "USDC"
          ? `${formatWithThousandsCommas(amount)} USDC`
          : isNativeGiftToken(token)
            ? `${formatWithThousandsCommas(amount)} SOL`
            : `${formatWithThousandsCommas(amount)} ${tokenSymbol}`;

      setCreatedGift({
        id: created.id,
        recipientHandle: normalizedHandle,
        claimUrl: created.claimUrl,
        amountLabel,
        fundingSig: signature,
      });
      setStatus("done");
      await refreshBalance();
      const { toast } = await import("@/lib/toast");
      toast.success(`Gift sent to @${normalizedHandle}!`);
    } catch (err) {
      // Best-effort: discard the unfunded draft when signing was rejected/aborted or the
      // funding tx failed on-chain. The server re-checks on-chain balances before canceling,
      // so a draft whose funds actually arrived is recovered to "funded" instead.
      const msg0 = err instanceof Error ? err.message : String(err);
      const failedOnChain = /failed on-chain/i.test(msg0);
      if (draftId && publicKey && !landedOk && (!broadcastStarted || failedOnChain)) {
        try {
          const cancelProof = await signWalletAuthWithPasskey("x-gift-cancel", draftId, publicKey);
          await fetch("/api/gift/x/cancel", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...walletAuthHeaders(cancelProof) },
            body: JSON.stringify({ giftId: draftId, senderWallet: publicKey }),
          });
        } catch {
          /* best-effort; the draft stays manageable on /gift/x */
        }
      }
      const msg = err instanceof Error ? err.message : "Could not send X gift";
      setError(msg);
      setStatus("error");
    }
  };

  const copyUrl = async () => {
    if (!createdGift) return;
    try {
      await navigator.clipboard.writeText(createdGift.claimUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  const maxUi = () => {
    if (!selected) return null;
    const dec = selected.isNativeSol ? 9 : selected.decimals;
    if (selected.isNativeSol) {
      const reserve = (CLAIM_FEE_LAMPORTS * 2 + 55_000) / LAMPORTS_PER_SOL;
      const ui = Math.max(0, (balance ?? selected.uiAmount ?? 0) - reserve);
      return formatAmountInput(ui, 9);
    }
    return formatAmountInput(Math.max(0, selected.uiAmount || 0), dec);
  };

  const presets = token === "SOL" ? PRESETS_SOL : token === "USDC" ? PRESETS_USDC : [];

  if (createdGift) {
    const tweetText = encodeURIComponent(
      `Hey @${createdGift.recipientHandle} — I sent you ${createdGift.amountLabel} on sol.new! Sign in with X to claim:`,
    );
    const tweetHref = `https://x.com/intent/tweet?text=${tweetText}&url=${encodeURIComponent(createdGift.claimUrl)}`;

    return (
      <div className="rounded-3xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03] p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
            <Check className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">
              {createdGift.amountLabel} locked for @{createdGift.recipientHandle}
            </h2>
            {lookup.kind === "found" ? (
              <div className="mt-1">
                <XProfileSummary profile={lookup.profile} size={28} />
              </div>
            ) : (
              <p className="text-sm text-gray-500 dark:text-white/50">
                Only @{createdGift.recipientHandle} can claim this gift after signing in with X.
              </p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/40 p-3.5 flex items-center justify-between gap-2">
          <span className="text-sm font-mono truncate text-gray-700 dark:text-white/80">
            {createdGift.claimUrl}
          </span>
          <button
            type="button"
            onClick={copyUrl}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-black px-3 py-1.5 text-xs font-semibold hover:opacity-90"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <a
            href={tweetHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 rounded-2xl bg-black dark:bg-white text-white dark:text-black px-4 py-3 text-sm font-semibold hover:opacity-90"
          >
            <Send className="h-4 w-4" />
            Post on X to notify @{createdGift.recipientHandle}
          </a>
          <Link
            href={`/gift/x/${createdGift.id}`}
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-gray-200 dark:border-white/15 px-4 py-3 text-sm font-medium hover:bg-gray-100 dark:hover:bg-white/5"
          >
            Open gift page
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-gray-200 dark:border-white/10 text-xs text-gray-500 dark:text-white/50">
          <Link href="/gift/x" className="underline hover:text-gray-900 dark:hover:text-white">
            Track &amp; refund sent X gifts
          </Link>
          <button
            type="button"
            onClick={() => {
              setCreatedGift(null);
              setHandleInput("");
              setAmount("");
              setMessage("");
              setStatus("idle");
            }}
            className="font-medium text-gray-900 dark:text-white hover:underline"
          >
            Send another
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {oauthConfigured === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <p>
            X sign-in is currently being finalized on sol.new. Recipients will be able to sign in
            with X and claim as soon as X OAuth keys are activated.
          </p>
        </div>
      )}

      <div className="rounded-3xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03] p-5 sm:p-6 space-y-5">
        {/* Recipient @handle */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/50">
            Recipient X handle
          </label>
          <div className="relative flex items-center">
            <span className="absolute left-3.5 text-gray-400 dark:text-white/40 font-semibold select-none">
              @
            </span>
            <input
              type="text"
              value={handleInput.replace(/^@+/, "")}
              onChange={(e) => setHandleInput(cleanHandleInput(e.target.value))}
              onPaste={(e) => {
                const text = e.clipboardData?.getData("text") ?? "";
                const parsed = parseXHandleInput(text);
                if (parsed.fromUrl) {
                  e.preventDefault();
                  // Pasted X/Twitter URL -> keep just the username (invalid/reserved URLs show the validation hint).
                  setHandleInput(parsed.handle ?? text.trim());
                }
              }}
              placeholder="elonmusk"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={300}
              disabled={busy}
              className="w-full rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/50 pl-8 pr-4 py-3 text-base font-medium outline-none focus:border-purple-500"
            />
          </div>
          <XHandleLookupStatus state={lookup} />
          {handleInput.trim() && !normalizedHandle && (
            <p className="text-xs text-red-500">
              Use 1–15 letters, numbers, or underscores.
            </p>
          )}
        </div>

        {/* Token / NFT + Amount */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/50">
              {selectedNft ? "NFT" : "Amount"}
            </label>
            {!selectedNft && selected && (
              <button
                type="button"
                onClick={() => {
                  const m = maxUi();
                  if (m) setAmount(m);
                }}
                className="text-xs text-purple-600 dark:text-purple-400 hover:underline"
              >
                Max: {formatWithThousandsCommas(formatTokenUi(selected.uiAmount, selected.decimals))} {selected.symbol}
              </button>
            )}
          </div>

          {selectedNft ? (
            <>
              <SelectedNftGiftCard
                nft={selectedNft}
                disabled={busy}
                onChangeClick={() => {
                  setPickerTab("nfts");
                  setPickerOpen(true);
                }}
              />
              <p className="text-[11px] text-gray-500 dark:text-white/45 px-1">
                {selectedNft.isPnft
                  ? "pNFT escrow includes a ~0.016 SOL refundable rent buffer."
                  : "NFT escrow includes a ~0.002 SOL refundable rent buffer."}
              </p>
            </>
          ) : (
            <>
              <div className="flex gap-2">
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  disabled={busy}
                  className="flex-1 min-w-0 rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/50 px-4 py-3 text-lg font-semibold outline-none focus:border-purple-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setPickerTab("tokens");
                    setPickerOpen(true);
                  }}
                  disabled={busy}
                  className="shrink-0 inline-flex items-center gap-2 rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/50 px-3.5 py-2.5 text-sm font-semibold hover:bg-gray-100 dark:hover:bg-white/10 cursor-pointer"
                >
                  <TokenIcon
                    token={{ symbol: tokenSymbol, icon: selected?.icon }}
                    size={20}
                  />
                  <span>{tokenSymbol}</span>
                  <ChevronDown className="h-4 w-4 opacity-60" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickerTab("nfts");
                    setPickerOpen(true);
                  }}
                  disabled={busy}
                  className="shrink-0 rounded-2xl border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20 px-3 py-2.5 text-xs font-semibold text-violet-700 dark:text-violet-300 transition cursor-pointer"
                >
                  NFTs
                </button>
              </div>

              {selected && parsedAmount > 0 && (
                <AmountUsdHint amount={amount} priceUsd={selected.priceUsd} />
              )}

              {presets.length > 0 && (
                <div className="flex gap-2 pt-1">
                  {presets.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setAmount(p)}
                      disabled={busy}
                      className="flex-1 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 py-1.5 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/10"
                    >
                      {token === "USDC" ? `${p}` : `${p} SOL`}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Expiry selector */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/50 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            Refundable after expiry
          </label>
          <div className="grid grid-cols-4 gap-2">
            {EXPIRY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setExpirySec(opt.value)}
                disabled={busy}
                className={`rounded-xl py-2 text-xs font-semibold border transition ${
                  expirySec === opt.value
                    ? "border-purple-500 bg-purple-500/15 text-purple-700 dark:text-purple-300"
                    : "border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-600 dark:text-white/60 hover:bg-gray-100 dark:hover:bg-white/10"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Optional note */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/50">
            Note (optional)
          </label>
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Coffee on me ☕"
            maxLength={140}
            disabled={busy}
            className="w-full rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/50 px-4 py-2.5 text-sm outline-none focus:border-purple-500"
          />
        </div>

        {error && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        {busy ? (
          <div className="flex items-center justify-center gap-2.5 rounded-2xl bg-purple-600/15 py-3.5 text-sm font-semibold text-purple-700 dark:text-purple-300">
            <Spinner />
            <span>
              {status === "auth"
                ? "Approve signature…"
                : status === "sending"
                  ? "Funding gift escrow…"
                  : "Confirming on Solana…"}
            </span>
          </div>
        ) : (
          <SlideToSend
            label={
              normalizedHandle && parsedAmount > 0
                ? `Slide to gift @${normalizedHandle}`
                : "Slide to send @X gift"
            }
            disabled={
              !normalizedHandle ||
              !Number.isFinite(parsedAmount) ||
              parsedAmount <= 0 ||
              (lookup.kind === "not_found" && lookup.handle === normalizedHandle)
            }
            onConfirm={handleSend} tone="amber"
          />
        )}

        <div className="flex items-center justify-between text-xs text-gray-500 dark:text-white/50 pt-1">
          <span>Verified with X sign-in</span>
          <Link href="/gift/x" className="underline hover:text-gray-900 dark:hover:text-white">
            Your X gifts &amp; refunds →
          </Link>
        </div>
      </div>

      {/* Token / NFT picker modal */}
      {pickerOpen && (
        <div className={SHEET_BACKDROP} onClick={() => setPickerOpen(false)}>
          <div className={SHEET_PANEL} onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-gray-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Choose what to gift</h3>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="text-sm text-gray-500 hover:text-gray-900 dark:hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-2 rounded-xl bg-black/5 dark:bg-white/[0.06] p-1 border border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setPickerTab("tokens")}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                    pickerTab === "tokens"
                      ? "bg-white dark:bg-violet-600 text-gray-900 dark:text-white shadow-sm"
                      : "text-gray-600 dark:text-white/60 hover:text-gray-900 dark:hover:text-white"
                  }`}
                >
                  Tokens
                </button>
                <button
                  type="button"
                  onClick={() => setPickerTab("nfts")}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                    pickerTab === "nfts"
                      ? "bg-white dark:bg-violet-600 text-gray-900 dark:text-white shadow-sm"
                      : "text-gray-600 dark:text-white/60 hover:text-gray-900 dark:hover:text-white"
                  }`}
                >
                  NFTs
                </button>
              </div>
            </div>
            <div className={SHEET_BODY}>
              {pickerTab === "nfts" ? (
                <NftGiftPickerGrid
                  owner={publicKey}
                  network={network}
                  selectedMint={selectedNft?.mint}
                  onSelect={(nft) => {
                    setSelectedNft(nft);
                    setAmount("1");
                    setError(null);
                    setPickerOpen(false);
                  }}
                />
              ) : (
                holdings.map((t) => (
                  <button
                    key={t.mint}
                    type="button"
                    onClick={() => {
                      setSelectedNft(null);
                      setSelected(t);
                      setAmount("");
                      setError(null);
                      setPickerOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-4 py-3 rounded-2xl hover:bg-gray-100 dark:hover:bg-white/5 text-left"
                  >
                    <TokenMetaRow token={t} />
                    <span className="text-sm font-mono">
                      {formatWithThousandsCommas(formatTokenUi(t.uiAmount, t.decimals))}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
