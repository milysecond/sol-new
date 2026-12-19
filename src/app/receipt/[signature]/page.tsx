"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, Search } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { Navbar } from "@/components/navbar";
import { ReceiptCard } from "@/components/receipt-card";
import { btnSecondary } from "@/lib/ui-buttons";
import {
  type ReceiptData,
  fetchReceipt,
  isValidSignature,
} from "@/lib/receipt";
import { analytics } from "@/lib/analytics";

export default function ReceiptSignaturePage() {
  const params = useParams<{ signature: string }>();
  const signature = typeof params.signature === "string" ? params.signature : "";
  const router = useRouter();
  const receiptRef = useRef<HTMLDivElement>(null);

  const valid = isValidSignature(signature);
  // Result is keyed by signature so navigation resets state without sync setState in effects.
  const [result, setResult] = useState<{
    signature: string;
    data: ReceiptData | null;
    error: string | null;
  } | null>(null);
  const settled = result?.signature === signature ? result : null;
  const data = settled?.data ?? null;
  const loading = valid && !settled;
  const error = !valid
    ? "Invalid transaction signature"
    : (settled?.error ?? null);

  useEffect(() => {
    if (!valid) return;

    let cancelled = false;

    fetchReceipt(signature)
      .then((tx) => {
        if (cancelled) return;
        setResult({ signature, data: tx, error: null });
        analytics.shareClicked("receipt_view", `/receipt/${signature}`);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setResult({
          signature,
          data: null,
          error: e instanceof Error ? e.message : "Failed to load transaction",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [signature, valid]);

  return (
    <div className="relative min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col overflow-x-clip">
      {/* Page-level brand glow behind the receipt */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(153,69,255,0.10),transparent_70%)] dark:bg-[radial-gradient(60%_60%_at_50%_0%,rgba(153,69,255,0.22),transparent_70%)]"
      />
      <div className="print:hidden relative">
        <Navbar />
      </div>

      <main className="relative flex-1 flex flex-col items-center px-4 py-4 sm:py-8 pb-safe">
        <div className="mx-auto w-full max-w-md px-0 sm:px-2 py-3 sm:py-6 space-y-4">
          {loading && (
            <div className="rounded-[28px] border border-black/10 dark:border-white/10 bg-white dark:bg-[#07070b] p-10 text-center">
              <Spinner size={32} className="w-8 h-8 text-purple-500 mx-auto mb-3" />
              <p className="text-sm text-gray-500 dark:text-white/40">
                Verifying transaction…
              </p>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-[28px] border border-rose-500/20 bg-rose-500/5 p-8 text-center space-y-3">
              <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
              <p className="text-rose-600 dark:text-rose-400 text-sm max-w-sm mx-auto leading-relaxed">
                {error}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {valid && (
                  <a
                    href={`https://solscan.io/tx/${signature}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium text-gray-600 dark:text-white/60 hover:text-purple-500 transition"
                  >
                    Open on Solscan
                  </a>
                )}
                <Link
                  href="/receipt"
                  className="text-sm font-medium text-purple-500 hover:underline"
                >
                  Try another signature
                </Link>
              </div>
            </div>
          )}

          {!loading && data && <ReceiptCard ref={receiptRef} tx={data} />}

          <div className="print:hidden flex justify-center pt-1">
            <button
              type="button"
              onClick={() => router.push("/receipt")}
              className={`${btnSecondary} text-sm`}
            >
              <Search className="w-4 h-4" />
              Look up another transaction
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
