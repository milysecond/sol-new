"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Compass,
  Gift,
  Landmark,
  Sparkles,
  Wallet,
  Download,
  LayoutGrid,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { CreateCta } from "@/components/create-cta";
import { btnSecondary, btnUtility } from "@/lib/ui-buttons";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { friendlyError } from "@/lib/friendly-errors";
import { PasskeyAutofill, OrderedAuthActions, signInLabel } from "@/components/passkey-autofill";
import { isPreviewPasskeyHost, PREVIEW_HOST_CREATE_MESSAGE } from "@/lib/passkey-wallet";
import { markOnboardDone, ONBOARD_STORAGE_KEY } from "@/lib/onboard";
import { WhatsAppGroupTeaser } from "@/components/whatsapp-group-teaser";

type Goal = "gift" | "swap" | "stake" | "explore";

const GOALS: {
  id: Goal;
  title: string;
  blurb: string;
  href: string;
  cta: string;
  icon: typeof Gift;
}[] = [
  {
    id: "gift",
    title: "Send a gift",
    blurb: "Link anyone can claim — even without a wallet yet.",
    href: "/gift",
    cta: "Open Gift",
    icon: Gift,
  },
  {
    id: "swap",
    title: "Swap tokens",
    blurb: "Any mint, passkey-signed, optional free network fee.",
    href: "/swap",
    cta: "Open Swap",
    icon: ArrowLeftRight,
  },
  {
    id: "stake",
    title: "Stake SOL",
    blurb: "Native stake to a validator — earn while you hold.",
    href: "/stake",
    cta: "Open Stake",
    icon: Landmark,
  },
  {
    id: "explore",
    title: "Just explore",
    blurb: "See your wallet, get funds, then browse the full app.",
    href: "/wallet",
    cta: "Open my wallet",
    icon: Sparkles,
  },
];

/** Extra “what’s next” tiles after explore (not the marketing splash). */
const EXPLORE_NEXT = [
  {
    href: "/wallet",
    title: "Your wallet",
    blurb: "Balance, address, send & receive",
    icon: Wallet,
  },
  {
    href: "/get",
    title: "Get funds",
    blurb: "Credits or receive SOL / USDC",
    icon: Download,
  },
  {
    href: "/gift",
    title: "Send a gift",
    blurb: "Share a claim link with anyone",
    icon: Gift,
  },
  {
    href: "/home#products",
    title: "Browse all apps",
    blurb: "Tokens, pay, stake, draw, and more",
    icon: LayoutGrid,
  },
] as const;

const GOAL_KEY = "sol.new.onboard.goal";

/**
 * Onboarding:
 * value → goal → create wallet → personal next step (never loop to marketing splash).
 */
export default function OnboardPage() {
  const router = useRouter();
  const { publicKey, wallets, connect, recover, loading, error: walletError, clearLoading } =
    useWallet();
  const [previewHost, setPreviewHost] = useState(false);
  useEffect(() => setPreviewHost(isPreviewPasskeyHost()), []);
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const busy = creating || loading;

  const cancelBusy = () => {
    setCreating(false);
    clearLoading();
    setError("Cancelled — try again when ready.");
  };

  const goalMeta = useMemo(
    () => GOALS.find((g) => g.id === goal) || GOALS[3]!,
    [goal],
  );

  useEffect(() => {
    try {
      const saved = localStorage.getItem(GOAL_KEY) as Goal | null;
      if (saved && GOALS.some((g) => g.id === saved)) setGoal(saved);
      // Returning user who already finished — go to wallet/home, not step 0
      if (localStorage.getItem(ONBOARD_STORAGE_KEY) === "1") {
        markOnboardDone(); // ensure cookie
      }
    } catch {
      /* ignore */
    }
  }, []);

  // If they already have a wallet mid-flow, don’t force create
  useEffect(() => {
    if (publicKey && step === 2) {
      // stay on step 2 with “Wallet ready”
    }
  }, [publicKey, step]);

  const skipToApp = () => {
    markOnboardDone();
    router.replace("/wallet");
  };

  const pickGoal = (id: Goal) => {
    setGoal(id);
    try {
      localStorage.setItem(GOAL_KEY, id);
    } catch {
      /* ignore */
    }
    setStep(2);
  };

  const createWallet = async () => {
    setError(null);
    setCreating(true);
    try {
      // Explicit new wallet for onboarding (not unlock-existing)
      const pk = await connect({ createNew: true });
      if (!pk || pk.length < 32) {
        setError("Wallet was not created. Approve Face ID / passkey and try again.");
        return;
      }
      // Only leave step 2 after a real address is live
      markOnboardDone();
      setStep(3);
    } catch (e) {
      setError(friendlyError(e, "Couldn't create wallet — try again"));
    } finally {
      setCreating(false);
    }
  };

  const unlockExisting = async () => {
    setError(null);
    setCreating(true);
    try {
      const pk = await (wallets.length === 1
        ? recover({ forAddress: wallets[0]!.pubkey })
        : recover({ forcePicker: true }));
      if (!pk || pk.length < 32) {
        setError("Could not unlock a wallet from that passkey. Try again or Find wallet.");
        return;
      }
      markOnboardDone();
      setStep(3);
    } catch (e) {
      setError(friendlyError(e, "Couldn't unlock passkey — try again"));
    } finally {
      setCreating(false);
    }
  };

  const finish = (href?: string) => {
    if (!publicKey) {
      setStep(2);
      setError("Create your wallet first — Face ID is required.");
      return;
    }
    markOnboardDone();
    router.replace(href || goalMeta.href);
  };

  // Never stay on success screen without a live wallet
  useEffect(() => {
    if (step === 3 && !publicKey) {
      setStep(2);
      setError((e) => e || "Wallet missing — create it with Face ID");
    }
  }, [step, publicKey]);

  return (
    <div className="relative min-h-dvh bg-[#f7f7fa] dark:bg-[#07060b] text-zinc-950 dark:text-zinc-50 flex flex-col overflow-x-clip">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[440px] sol-spotlight" />
      <Navbar />
      <main className="relative z-10 flex-1 w-full max-w-md mx-auto px-4 pt-8 pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
        <div className="flex gap-1.5 mb-8">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`h-1 flex-1 rounded-full transition ${
                i <= step ? "bg-violet-500" : "bg-black/10 dark:bg-white/10"
              }`}
            />
          ))}
        </div>

        {step === 0 && (
          <div className="space-y-8 text-center">
            <div className="flex justify-center py-4">
              <Spinner size={64} state="breathing" label="sol.new" />
            </div>
            <div className="space-y-2.5">
              <p className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/25 bg-violet-500/10 px-3 py-1 text-[11px] uppercase tracking-[0.14em] text-violet-600 dark:text-violet-300 font-semibold">
                Welcome to sol.new
              </p>
              <h1 className="text-3xl sm:text-[2rem] font-bold tracking-tight leading-tight text-zinc-950 dark:text-white">
                A Solana wallet in your Face&nbsp;ID
              </h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-sm mx-auto">
                No seed phrase. Send, swap, gift, stake — secured by the same
                passkey that unlocks your phone.
              </p>
            </div>
            <ul className="text-left space-y-2.5 max-w-sm mx-auto">
              {[
                "Wallet in seconds",
                "Gifts anyone can claim",
                "Swap & stake when you’re ready",
              ].map((t) => (
                <li
                  key={t}
                  className="flex items-center gap-2.5 text-sm text-gray-700 dark:text-white/80"
                >
                  <span className="w-5 h-5 rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3" />
                  </span>
                  {t}
                </li>
              ))}
            </ul>
            <CreateCta variant="app" fullWidth className="items-center" />
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`${btnSecondary} w-full min-h-[48px] dark:bg-white/[0.1] dark:border-white/30 dark:text-white`}
            >
              Set up my wallet <ArrowRight className="w-4 h-4" />
            </button>
            <div className="space-y-2">
              <p className="text-[11px] text-gray-500 dark:text-white/70">Already set up?</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={skipToApp} className={`${btnUtility} w-full dark:bg-white/[0.1] dark:border-white/30 dark:text-white`}>
                  Open wallet
                </button>
                <Link href="/wallet/find" className={`${btnUtility} w-full dark:bg-white/[0.1] dark:border-white/30 dark:text-white`}>
                  Find my wallet
                </Link>
              </div>
            </div>
            <WhatsAppGroupTeaser />
          </div>
        )}

        {step === 1 && (
          <div className="space-y-6">
            <CreateCta variant="app" fullWidth className="items-center" />
            <div className="text-center space-y-2">
              <h1 className="text-2xl font-bold tracking-tight">
                What do you want first?
              </h1>
              <p className="text-sm text-gray-500">
                We’ll take you there after your wallet is ready.
              </p>
            </div>
            <div className="space-y-2">
              {GOALS.map((g) => {
                const Icon = g.icon;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => pickGoal(g.id)}
                    className="w-full text-left rounded-2xl border border-black/10 dark:border-white/10 hover:border-violet-500/40 hover:bg-violet-500/5 px-4 py-3.5 flex items-start gap-3 transition"
                  >
                    <span className="w-10 h-10 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold text-sm">{g.title}</span>
                      <span className="block text-xs text-gray-500 mt-0.5">
                        {g.blurb}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setStep(0)}
              className={`${btnUtility} w-full`}
            >
              Back
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-6 text-center">
            <CreateCta variant="app" fullWidth className="items-center" hint="Make a token in seconds — your wallet is created when you need it." />
            <div className="flex justify-center py-2">
              {busy ? (
                <Spinner size={64} state="composing" label="Creating wallet" />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                  <Wallet className="w-8 h-8" />
                </div>
              )}
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-bold tracking-tight">
                {publicKey
                  ? "Wallet ready"
                  : busy
                    ? "Approve passkey…"
                    : "Your wallet"}
              </h1>
              <p className="text-sm text-gray-500 max-w-sm mx-auto">
                {publicKey
                  ? "You're connected. Next we’ll open your first step."
                  : busy
                    ? "Look for a fingerprint / face / screen-lock prompt. If nothing appears, cancel and try again."
                    : wallets.length
                      ? "Sign in with your sol.new passkey, or create another wallet."
                      : "New here? Create a new wallet with Face ID — no seed phrase. Already have a passkey on this phone? Sign in below."}
              </p>
            </div>
            {(error || walletError) && (
              <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">
                {error || walletError}
              </div>
            )}
            {publicKey ? (
              <button
                type="button"
                onClick={() => {
                  markOnboardDone();
                  setStep(3);
                }}
                className="w-full min-h-[48px] rounded-2xl border border-black/10 dark:border-white/15 text-gray-700 dark:text-white/80 hover:bg-black/5 dark:hover:bg-white/10 font-medium"
              >
                See what&apos;s next
              </button>
            ) : (
              <>
                <PasskeyAutofill onSignedIn={() => { markOnboardDone(); setStep(3); }} />
                <OrderedAuthActions
                  hasLocal={wallets.length > 0}
                  signIn={
                    <button
                      type="button"
                      onClick={() => void unlockExisting()}
                      disabled={busy}
                      className={wallets.length > 0
                        ? "w-full min-h-[52px] rounded-2xl border border-violet-500/40 text-violet-700 dark:text-violet-300 font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
                        : "w-full min-h-[52px] rounded-2xl border border-violet-500/40 text-violet-700 dark:text-violet-300 font-semibold disabled:opacity-50"}
                    >
                      {busy && <Spinner size={20} state="composing" />}
                      {busy ? "Waiting for passkey…" : signInLabel(wallets)}
                    </button>
                  }
                  create={
                    <button
                      type="button"
                      onClick={() => void createWallet()}
                      disabled={busy || previewHost}
                      className={wallets.length > 0
                        ? "w-full min-h-[52px] rounded-2xl border border-violet-500/40 text-violet-700 dark:text-violet-300 font-semibold disabled:opacity-50"
                        : "w-full min-h-[52px] rounded-2xl border border-violet-500/40 text-violet-700 dark:text-violet-300 font-semibold disabled:opacity-50 flex items-center justify-center gap-2"}
                    >
                      Create a new wallet
                    </button>
                  }
                />
                {previewHost && (
                  <p className="text-xs text-amber-600 dark:text-amber-300">
                    {PREVIEW_HOST_CREATE_MESSAGE}
                  </p>
                )}
                {busy && (
                  <button
                    type="button"
                    onClick={cancelBusy}
                    className="w-full min-h-[48px] rounded-2xl bg-black/5 dark:bg-white/5 text-sm font-semibold text-amber-700 dark:text-amber-300"
                  >
                    Cancel — try again
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => {
                cancelBusy();
                setStep(1);
              }}
              className="w-full text-xs text-gray-400"
            >
              Back
            </button>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6 text-center">
            <CreateCta variant="app" fullWidth className="items-center" />
            <div className="flex justify-center">
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <Check className="w-8 h-8" />
              </div>
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-bold tracking-tight">
                {goal === "explore"
                  ? "You’re in — here’s what’s next"
                  : `You’re set for ${goalMeta.title.toLowerCase()}`}
              </h1>
              <p className="text-sm text-gray-500 max-w-sm mx-auto">
                {goal === "explore"
                  ? "Pick a next step. You won’t be sent back to the start screen."
                  : goalMeta.blurb}
              </p>
              {publicKey && (
                <p className="text-xs font-mono text-violet-600 dark:text-violet-400 bg-violet-500/10 border border-violet-500/20 rounded-full inline-flex px-3 py-1 mt-1">
                  {publicKey.slice(0, 4)}…{publicKey.slice(-4)}
                </p>
              )}
            </div>

            {goal === "explore" ? (
              <div className="space-y-2 text-left">
                {EXPLORE_NEXT.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.href}
                      type="button"
                      onClick={() => finish(item.href)}
                      className="w-full rounded-2xl border border-black/10 dark:border-white/10 hover:border-violet-500/40 hover:bg-violet-500/5 px-4 py-3.5 flex items-start gap-3 transition text-left"
                    >
                      <span className="w-10 h-10 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-sm">
                          {item.title}
                        </span>
                        <span className="block text-xs text-gray-500 mt-0.5">
                          {item.blurb}
                        </span>
                      </span>
                      <ArrowRight className="w-4 h-4 text-gray-400 mt-3 shrink-0" />
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-black/10 dark:border-white/10 p-4 text-left space-y-2">
                  <p className="text-xs text-gray-500 uppercase tracking-wide flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5" /> Your first move
                  </p>
                  <p className="font-semibold">{goalMeta.title}</p>
                  <p className="text-sm text-gray-500">{goalMeta.blurb}</p>
                </div>
                <button
                  type="button"
                  onClick={() => finish()}
                  className="w-full min-h-[48px] rounded-2xl border border-black/10 dark:border-white/15 text-gray-700 dark:text-white/80 hover:bg-black/5 dark:hover:bg-white/10 font-medium flex items-center justify-center gap-2"
                >
                  {goalMeta.cta} <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}

            {!publicKey && (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="w-full text-xs text-amber-600"
              >
                Wallet missing — create it
              </button>
            )}
            <button
              type="button"
              onClick={() => finish("/wallet")}
              className="w-full text-xs text-gray-400"
            >
              Skip to wallet
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
