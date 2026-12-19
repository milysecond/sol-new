"use client";

import { forwardRef, useState, type RefObject } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Link2,
  MessageSquareText,
  Share2,
  XCircle,
} from "lucide-react";
import { Spinner } from "@/components/spinner";
import { toast } from "@/lib/toast";
import { btnFull, btnPrimary, btnSecondary } from "@/lib/ui-buttons";
import {
  type ReceiptData,
  formatLamportsAsSol,
  formatReceiptAmount,
  formatTimestamp,
  formatUSD,
  shortAddr,
  shortSig,
} from "@/lib/receipt";

function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = async (text: string, label = "Copied") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(label);
      setTimeout(() => setCopied(false), 1500);
      return true;
    } catch {
      toast.error("Couldn't copy");
      return false;
    }
  };
  return { copied, copy };
}

/** Address / signature row with an always-visible copy button. */
function CopyRow({
  label,
  value,
  display,
  href,
}: {
  label: string;
  value: string;
  display?: string;
  href?: string;
}) {
  const { copied, copy } = useCopy();
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <span className="text-sm text-gray-500 dark:text-white/45 shrink-0">{label}</span>
      <div className="flex items-center gap-1.5 min-w-0">
        {href ? (
          <Link
            href={href}
            className="font-mono text-sm text-gray-900 dark:text-white truncate hover:text-purple-600 dark:hover:text-purple-300 transition"
            title={value}
          >
            {display ?? value}
          </Link>
        ) : (
          <span className="font-mono text-sm text-gray-900 dark:text-white truncate" title={value}>
            {display ?? value}
          </span>
        )}
        <button
          type="button"
          onClick={() => void copy(value, `${label} copied`)}
          aria-label={`Copy ${label.toLowerCase()}`}
          title={`Copy ${label.toLowerCase()}`}
          className="print:hidden shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full text-gray-500 dark:text-white/50 bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/10 transition active:scale-95"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <span className="text-sm text-gray-500 dark:text-white/45">{label}</span>
      <span className={`text-sm text-gray-900 dark:text-white text-right ${mono ? "font-mono" : ""}`}>
        {value}
      </span>
    </div>
  );
}

export const ReceiptCard = forwardRef<HTMLDivElement, { tx: ReceiptData }>(
  function ReceiptCard({ tx }, ref) {
    const amount = formatReceiptAmount(tx);
    const symbol = tx.tokenSymbol || "SOL";
    const failed = tx.status === "failed";
    const hasAmount = tx.type !== "unknown" && tx.amount > 0;
    const [sharing, setSharing] = useState(false);
    const link = useCopy();
    const memoCopy = useCopy();

    const receiptUrl = () =>
      `${typeof window !== "undefined" ? window.location.origin : "https://sol.new"}/receipt/${tx.signature}`;

    const sharePayload = async () => {
      const { receiptSharePayload } = await import("@/lib/share-copy");
      return receiptSharePayload({
        amount,
        symbol,
        signature: tx.signature,
        counterparty: tx.to || tx.from || null,
        direction: failed ? null : "sent",
        failed,
      });
    };

    const handleShare = async () => {
      const el = (ref as RefObject<HTMLDivElement | null>)?.current;
      setSharing(true);
      try {
        const payload = await sharePayload();
        let file: File | null = null;
        if (el) {
          try {
            const { toPng } = await import("html-to-image");
            const dark = document.documentElement.classList.contains("dark");
            const dataUrl = await toPng(el, {
              pixelRatio: 2,
              backgroundColor: dark ? "#000000" : "#ffffff",
              cacheBust: true,
            });
            const blob = await (await fetch(dataUrl)).blob();
            file = new File([blob], `sol-new-receipt-${tx.signature.slice(0, 8)}.png`, {
              type: "image/png",
            });
          } catch {
            file = null;
          }
        }
        if (file && navigator.share && navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: payload.title, text: payload.text, url: payload.url, files: [file] });
        } else if (navigator.share) {
          await navigator.share({ title: payload.title, text: payload.text, url: payload.url });
        } else {
          await navigator.clipboard.writeText(`${payload.text}`);
          toast.success("Receipt link copied");
        }
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") {
          try {
            await navigator.clipboard.writeText(receiptUrl());
            toast.success("Receipt link copied");
          } catch {
            toast.error("Share failed");
          }
        }
      } finally {
        setSharing(false);
      }
    };

    const typeLabel = failed
      ? tx.type === "spl-transfer"
        ? `Failed ${symbol} transfer`
        : tx.type === "sol-transfer"
          ? "Failed SOL transfer"
          : "Failed transaction"
      : tx.type === "spl-transfer"
        ? `${symbol} transfer`
        : tx.type === "sol-transfer"
          ? "SOL transfer"
          : "Transaction";

    const statusLabel = failed ? "Failed" : tx.status === "finalized" ? "Finalized" : "Confirmed";
    const memoLines = tx.memo ? tx.memo.split("\n").filter(Boolean) : [];

    return (
      <div className="space-y-3">
        <div
          ref={ref}
          data-testid="receipt-card"
          className={`relative overflow-hidden rounded-[28px] border bg-white dark:bg-[#07070b] shadow-[0_20px_60px_-30px_rgba(153,69,255,0.45)] ${
            failed ? "border-rose-500/40" : "border-black/10 dark:border-white/10"
          }`}
        >
          {/* Brand accent: Solana purple → green hairline across the top */}
          <div
            aria-hidden
            className={`h-1 w-full ${
              failed ? "bg-rose-500" : "bg-gradient-to-r from-[#9945FF] via-[#7c6cff] to-[#14F195]"
            }`}
          />
          {/* Soft brand glows */}
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-20 h-64 w-64 rounded-full bg-[#9945FF]/15 dark:bg-[#9945FF]/25 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute top-40 -left-24 h-56 w-56 rounded-full bg-[#14F195]/10 dark:bg-[#14F195]/10 blur-3xl"
          />

          <div className="relative px-5 sm:px-6 pt-5 pb-5">
            {/* Brand header */}
            <div className="flex items-center justify-between gap-3">
              <Link href="/home" className="flex items-center gap-2 min-w-0" aria-label="sol.new home">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icon-192.png" alt="" className="w-8 h-8 rounded-lg" />
                <span className="text-lg font-bold tracking-tight text-gray-900 dark:text-white">
                  sol<span className="text-purple-500 dark:text-purple-400">.new</span>
                </span>
                <span className="ml-1 rounded-full border border-black/10 dark:border-white/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-white/55">
                  Receipt
                </span>
              </Link>
              <div
                data-testid="receipt-status"
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold shrink-0 border ${
                  failed
                    ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                    : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                }`}
              >
                {failed ? <XCircle className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                {failed ? statusLabel : `Verified · ${statusLabel}`}
              </div>
            </div>

            {/* Amount hero */}
            <div className="mt-6 text-center">
              <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-white/50">
                {tx.tokenLogoURI && tx.type === "spl-transfer" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={tx.tokenLogoURI}
                    alt=""
                    className="w-4 h-4 rounded-full"
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                ) : null}
                <span>{typeLabel}</span>
              </div>
              {hasAmount ? (
                <div
                  data-testid="receipt-amount"
                  className={`mt-1 text-4xl sm:text-5xl font-extrabold tracking-tight ${
                    failed ? "text-gray-400 line-through" : "text-gray-900 dark:text-white"
                  }`}
                >
                  {amount}{" "}
                  <span className="text-2xl sm:text-3xl font-bold text-purple-500 dark:text-purple-400">
                    {symbol}
                  </span>
                </div>
              ) : (
                <div className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">
                  On-chain transaction
                </div>
              )}
              {hasAmount && tx.usdValue != null && tx.usdValue > 0 && (
                <div className="mt-1 text-base text-gray-500 dark:text-white/50">≈ {formatUSD(tx.usdValue)}</div>
              )}
              <div className="mt-2 text-xs text-gray-400 dark:text-white/40">{formatTimestamp(tx.timestamp)}</div>
            </div>

            {failed && (
              <div className="mt-4 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                <p className="font-semibold mb-0.5">This transaction failed on-chain</p>
                <p className="opacity-90 break-all">
                  {tx.error
                    ? String(tx.error).slice(0, 280)
                    : "The network rejected or reverted this transfer. No funds should have moved."}
                </p>
              </div>
            )}

            {/* On-chain memo callout */}
            {memoLines.length > 0 && (
              <div
                data-testid="receipt-memo"
                className="mt-5 rounded-2xl border border-purple-500/25 bg-gradient-to-br from-purple-500/[0.08] to-[#14F195]/[0.06] dark:from-purple-500/[0.14] dark:to-[#14F195]/[0.06] px-4 py-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-purple-600 dark:text-purple-300">
                    <MessageSquareText className="w-3.5 h-3.5" />
                    On-chain memo
                  </div>
                  <button
                    type="button"
                    onClick={() => void memoCopy.copy(tx.memo || "", "Memo copied")}
                    className="print:hidden inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-gray-500 dark:text-white/55 hover:text-gray-900 dark:hover:text-white transition"
                    aria-label="Copy memo"
                  >
                    {memoCopy.copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    Copy
                  </button>
                </div>
                <div className="mt-1.5 space-y-1">
                  {memoLines.map((line, i) => (
                    <p
                      key={i}
                      className="text-base sm:text-lg font-medium leading-snug text-gray-900 dark:text-white break-words whitespace-pre-wrap"
                    >
                      {line}
                    </p>
                  ))}
                </div>
              </div>
            )}

            {/* Parties + details */}
            <div className="mt-5 divide-y divide-black/[0.06] dark:divide-white/[0.08] border-y border-black/[0.06] dark:border-white/[0.08]">
              {tx.from && (
                <CopyRow label="From" value={tx.from} display={shortAddr(tx.from, 6)} href={`/address/${tx.from}`} />
              )}
              {tx.to && <CopyRow label="To" value={tx.to} display={shortAddr(tx.to, 6)} href={`/address/${tx.to}`} />}
              <DetailRow label="Network fee" value={`${formatLamportsAsSol(tx.fee)} SOL`} />
              {tx.slot > 0 && <DetailRow label="Slot" value={tx.slot.toLocaleString("en-US")} mono />}
              <CopyRow label="Signature" value={tx.signature} display={shortSig(tx.signature)} />
            </div>

            {/* Actions */}
            <div className="print:hidden mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleShare}
                disabled={sharing}
                className={`${btnPrimary} ${btnFull} text-sm`}
              >
                {sharing ? <Spinner size={16} className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                Share receipt
              </button>
              <button
                type="button"
                onClick={() => void link.copy(receiptUrl(), "Receipt link copied")}
                className={`${btnSecondary} ${btnFull} text-sm`}
              >
                {link.copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Link2 className="w-4 h-4" />}
                {link.copied ? "Copied" : "Copy link"}
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 text-xs">
              <a
                href={`https://solscan.io/tx/${tx.signature}`}
                target="_blank"
                rel="noopener noreferrer"
                className="print:hidden inline-flex items-center gap-1 font-medium text-gray-500 dark:text-white/55 hover:text-gray-900 dark:hover:text-white transition"
              >
                View on Solscan <ExternalLink className="w-3 h-3" />
              </a>
              <span className="inline-flex items-center gap-1 text-gray-400 dark:text-white/35">
                Verified on sol.new
              </span>
            </div>
          </div>
        </div>

        {/* Subtle sol.new CTA */}
        <Link
          href="/pay"
          className="print:hidden group flex items-center justify-between gap-3 rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] px-4 py-3 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon-192.png" alt="" className="w-6 h-6 rounded-md" />
            <span className="text-sm text-gray-600 dark:text-white/65 truncate">
              Send SOL with a memo on <span className="font-semibold text-gray-900 dark:text-white">sol.new</span>
            </span>
          </span>
          <ArrowRight className="w-4 h-4 text-gray-400 dark:text-white/40 group-hover:translate-x-0.5 transition" />
        </Link>
      </div>
    );
  },
);
