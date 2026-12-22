"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Wallet,
  Download,
  CreditCard,
  Send,
  Image as ImageIcon,
  Coins,
  ShieldCheck,
  Copy,
  Check,
  ArrowRight,
  Settings,
  ArrowLeft,
} from "lucide-react";
import { useWallet } from "@/lib/wallet-context";
import { Navbar } from "@/components/navbar";
import { CreateCta } from "@/components/create-cta";
import { ConnectGate } from "@/components/connect-gate";
import { Spinner } from "@/components/spinner";
import { FaucetFooter } from "@/components/faucet-footer";
import { formatSol, useHideBalances } from "@/lib/privacy";
import { SolBalance } from "@/components/sol-balance";
import { addressPath, EXPLORER_LABEL } from "@/lib/explorer";
import { copyAddress as writeAddress } from "@/lib/copy-text";
import { btnUtility } from "@/lib/ui-buttons";

const tabs = [
  { id: "get", label: "Get", icon: Download, path: "/wallet/get" },
  { id: "pay", label: "Pay", icon: CreditCard, path: "/wallet/pay" },
  { id: "send", label: "Send", icon: Send, path: "/wallet/send" },
  { id: "token", label: "Tokens", icon: Coins, path: "/wallet/token" },
  { id: "nft", label: "NFTs", icon: ImageIcon, path: "/wallet/nft" },
  { id: "multisig", label: "Multi", icon: ShieldCheck, path: "/wallet/multisig" },
  { id: "settings", label: "Settings", icon: Settings, path: "/wallet/settings" },
];

export function WalletShell({ children }: { children: React.ReactNode }) {
  const { publicKey, balance, walletKind } = useWallet();
  const pathname = usePathname();
  const router = useRouter();
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [hideBalances] = useHideBalances();

  const activeTab =
    tabs.find((t) => pathname === t.path || pathname?.startsWith(t.path + "/"))
      ?.id || "get";

  const copyAddress = () => {
    if (!publicKey) return;
    void writeAddress(publicKey).then((ok) => {
      if (!ok) return;
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 2000);
    });
  };

  const balLabel =
    balance === null ? null : formatSol(hideBalances, balance, 4);

  /** Longer id for Seeker sticky status — 6…6 */
  const idLabel = publicKey
    ? publicKey.length > 16
      ? `${publicKey.slice(0, 6)}…${publicKey.slice(-6)}`
      : publicKey
    : null;

  return (
    <div className="min-h-screen bg-[#f7f7fa] dark:bg-[#07060b] text-zinc-950 dark:text-zinc-50 flex flex-col pb-20 sm:pb-0">
      <Navbar />
      <main className="flex-1 w-full min-w-0 pb-4 sm:pb-8">
        {pathname === "/wallet/get" && (
          <div className="mx-auto w-full max-w-2xl px-3 sm:px-6 pt-3 sm:pt-6 flex flex-col gap-3">
            {/* /wallet/get is treated as a home route (no header Back), so offer an explicit Back link to /home here. */}
            <div className="flex items-center">
              <Link href="/home" aria-label="Back to home" className={`${btnUtility} text-sm`}>
                <ArrowLeft size={16} strokeWidth={2.25} aria-hidden />
                Back
              </Link>
            </div>
            {publicKey && <CreateCta variant="app" fullWidth />}
          </div>
        )}
        <ConnectGate action="view your wallet">
          <div className="mx-auto w-full max-w-2xl px-3 sm:px-6 py-3 sm:py-6 space-y-2.5 sm:space-y-3">
            <div className="sticky top-0 z-20 flex items-center justify-between gap-2 bg-white/95 dark:bg-[#0f0d17]/95 backdrop-blur-xl border border-zinc-900/10 dark:border-white/[0.10] rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-sm dark:shadow-[0_8px_28px_rgba(0,0,0,0.45)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-violet-500/12 dark:bg-violet-500/18 ring-1 ring-inset ring-violet-500/25 flex items-center justify-center shrink-0">
                  <Wallet size={18} className="text-violet-600 dark:text-violet-300 sm:hidden" />
                  <Wallet size={20} className="text-violet-600 dark:text-violet-300 hidden sm:block" />
                </div>
                <div className="min-w-0">
                  {balLabel !== null ? (
                    <p className="text-zinc-950 dark:text-zinc-50 font-mono font-bold text-base sm:text-lg leading-tight">
                      <SolBalance
                        sol={balance}
                        solText={balLabel}
                        hide={hideBalances}
                        usdClassName="text-zinc-500 dark:text-violet-300/75 font-normal"
                      />
                    </p>
                  ) : (
                    <p className="text-zinc-950 dark:text-zinc-50 font-mono font-bold text-base sm:text-lg leading-tight flex items-center gap-2">
                      <Spinner size={16} className="text-violet-400" />
                      <span className="text-sm font-normal opacity-60">fetching…</span>
                    </p>
                  )}
                  {/* Full id on one line when possible — status identity */}
                  <button
                    type="button"
                    onClick={copyAddress}
                    className="text-left max-w-full group"
                    title={publicKey || undefined}
                  >
                    <p className="text-zinc-500 dark:text-zinc-400 text-[11px] sm:text-xs font-mono truncate select-none group-active:text-violet-400">
                      {idLabel}
                      {walletKind === "external" && (
                        <span className="ml-1.5 text-[10px] font-sans text-violet-500 dark:text-violet-400">
                          ext
                        </span>
                      )}
                    </p>
                  </button>
                </div>
              </div>
              <div className="flex gap-1 shrink-0">
                <button
                  type="button"
                  onClick={copyAddress}
                  className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center touch-manipulation active:scale-95 bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/15 rounded-full transition"
                  title="Copy address"
                  aria-label="Copy address"
                >
                  {copiedAddress ? (
                    <Check className="w-4 h-4 text-green-400" />
                  ) : (
                    <Copy className="w-4 h-4 text-gray-500 dark:text-white/50" />
                  )}
                </button>
                {publicKey && (
                  <Link
                    href={addressPath(publicKey)}
                    className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center touch-manipulation active:scale-95 bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/15 rounded-full transition"
                    title={EXPLORER_LABEL}
                    aria-label={EXPLORER_LABEL}
                  >
                    <ArrowRight className="w-4 h-4 text-gray-500 dark:text-white/50" />
                  </Link>
                )}
              </div>
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-0.5 px-0.5">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    try {
                      navigator?.vibrate?.(10);
                    } catch {
                      /* ignore */
                    }
                    router.push(t.path);
                  }}
                  className={`flex-1 min-w-[3.25rem] min-h-[48px] flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 rounded-full text-[10px] sm:text-[11px] font-semibold touch-manipulation select-none transition cursor-pointer active:scale-95 ${
                    activeTab === t.id
                      ? "bg-violet-600 text-white border border-violet-400/40 shadow-[0_0_16px_rgba(124,58,237,0.4)]"
                      : "bg-white/85 dark:bg-[#13101e] text-zinc-600 dark:text-zinc-400 border border-zinc-900/10 dark:border-white/[0.10] hover:border-violet-500/35 hover:text-zinc-950 dark:hover:text-zinc-100"
                  }`}
                >
                  <t.icon size={15} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            {children}
          </div>
        </ConnectGate>
      </main>
      <FaucetFooter />
    </div>
  );
}
