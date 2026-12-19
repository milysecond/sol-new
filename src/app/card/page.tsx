"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CreditCard, Eye, EyeOff, LockOpen, RefreshCw, ShieldCheck, Smartphone, Snowflake, Sparkles } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { ConnectGate } from "@/components/connect-gate";
import { AddressSkeleton } from "@/components/address-skeleton";
import { QrCode } from "@/components/qr-code";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { friendlyError } from "@/lib/friendly-errors";
import { ensureDocumentFocusForPasskey } from "@/lib/passkey-wallet";
import { signWalletAuthWithPasskey } from "@/lib/wallet-auth-client";
import { btnPrimary, btnSecondary, btnFull } from "@/lib/ui-buttons";
import {
  VIBED_ACTIVATION_POLL_MS,
  VIBED_REVEAL_MS,
  normalizePhone,
  topupMinimum,
  validateTopupAmount,
  type CardTxn,
  type CardView,
} from "@/lib/vibed";

const card = "rounded-3xl border border-black/10 bg-white p-5 sm:p-6 dark:border-white/10 dark:bg-white/[0.03]";
const input =
  "w-full min-h-[52px] rounded-2xl border border-black/15 bg-white px-4 text-base text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500/60 dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/35";
const label = "mb-1.5 block text-sm font-semibold text-gray-800 dark:text-white/85";

type ApiErr = { error?: string; code?: string | null };
class CardApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch("/api/vibed" + path, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T & ApiErr;
  if (!res.ok) throw new CardApiError(data.error || "Something went wrong. Please try again.", res.status, data.code ?? null);
  return data;
}

const usd = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function isPhone(): boolean {
  if (typeof window === "undefined") return false;
  return /iphone|ipad|ipod|android/i.test(navigator.userAgent) || window.matchMedia("(pointer: coarse) and (max-width: 820px)").matches;
}

function ErrorNote({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <p role="alert" className="mt-3 rounded-2xl border border-red-500/25 bg-red-500/[0.06] px-4 py-3 text-sm font-medium text-red-700 dark:text-red-300">
      {msg}
    </p>
  );
}

function CardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="aspect-[1.586/1] w-full max-w-md animate-pulse rounded-3xl bg-black/[0.07] dark:bg-white/[0.08]" />
      <AddressSkeleton label="Loading your card" />
      <AddressSkeleton label="Loading your card" className="max-w-[60%]" />
    </div>
  );
}

export default function CardPage() {
  const { publicKey } = useWallet();
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    api<{ enabled: boolean }>("/status")
      .then((d) => setEnabled(d.enabled))
      .catch(() => setEnabled(false));
  }, []);

  return (
    <div className="min-h-screen bg-zinc-50 text-gray-900 dark:bg-black dark:text-white">
      <Navbar />
      <main className="mx-auto w-full min-w-0 max-w-xl px-4 pb-28 pt-5 sm:px-6 sm:pb-20 sm:pt-8">
        <PageTransition>
          <header className="relative overflow-hidden rounded-3xl border border-purple-500/20 bg-gradient-to-br from-purple-500/[0.12] via-purple-500/[0.04] to-transparent p-5 sm:p-7">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/25 bg-white/70 px-3 py-1 text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-purple-700 dark:bg-black/30 dark:text-purple-300">
              <CreditCard size={13} strokeWidth={2.25} aria-hidden />
              Virtual card
            </span>
            <h1 className="mt-3 text-[clamp(2rem,7vw,2.8rem)] font-bold leading-tight tracking-tight">Your card</h1>
            <p className="mt-2 text-[1.02rem] leading-snug text-gray-600 dark:text-white/70">
              A virtual card you can top up and add to Apple Pay or Google Pay. Pay anywhere cards work.
            </p>
          </header>

          <div className="mt-5">
            {enabled === null ? (
              <div className={card}>
                <CardSkeleton />
              </div>
            ) : !enabled ? (
              <div className={card + " text-center"} data-testid="cards-coming-soon">
                <Sparkles className="mx-auto text-purple-500" size={30} aria-hidden />
                <h2 className="mt-3 text-xl font-bold">Cards coming soon</h2>
                <p className="mt-2 text-gray-600 dark:text-white/65">
                  Virtual cards for Apple Pay and Google Pay are almost here. Check back shortly.
                </p>
              </div>
            ) : !publicKey ? (
              <ConnectGate action="get your card">
                <span />
              </ConnectGate>
            ) : (
              <CardApp wallet={publicKey} />
            )}
          </div>
        </PageTransition>
      </main>
    </div>
  );
}

type Phase = "loading" | "locked" | "none" | "card";

function CardApp({ wallet }: { wallet: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [view, setView] = useState<CardView | null>(null);
  const [stale, setStale] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<{ wallet: string; card: CardView | null; stale?: boolean }>("/card");
      if (d.wallet !== wallet) {
        setPhase("locked");
        return;
      }
      setView(d.card);
      setStale(!!d.stale);
      setPhase(d.card ? "card" : "none");
      setErr(null);
    } catch (e) {
      if (e instanceof CardApiError && e.code === "NO_SESSION") setPhase("locked");
      else {
        setErr(e instanceof Error ? e.message : "Couldn't load your card.");
        setPhase((p) => (p === "loading" ? "locked" : p));
      }
    }
  }, [wallet]);

  useEffect(() => {
    setPhase("loading");
    void load();
  }, [load]);

  const unlock = async () => {
    setBusy(true);
    setErr(null);
    try {
      ensureDocumentFocusForPasskey();
      const auth = await signWalletAuthWithPasskey("vibed-session", "self", wallet);
      await api("/session", { method: "POST", body: { auth } });
      setPhase("loading");
      await load();
    } catch (e) {
      setErr(e instanceof CardApiError ? e.message : friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  if (phase === "loading")
    return (
      <div className={card}>
        <CardSkeleton />
      </div>
    );

  if (phase === "locked")
    return (
      <div className={card}>
        <ShieldCheck className="text-purple-500" size={28} aria-hidden />
        <h2 className="mt-2 text-xl font-bold">Open your card</h2>
        <p className="mt-1 text-gray-600 dark:text-white/65">Confirm with Face ID or your wallet once. It stays open for 12 hours on this device.</p>
        <button type="button" onClick={unlock} disabled={busy} className={btnPrimary + " " + btnFull + " mt-4"}>
          {busy ? <Spinner /> : "Continue"}
        </button>
        <ErrorNote msg={err} />
      </div>
    );

  if (phase === "none") return <GetCard onDone={load} />;

  return <CardPanel view={view!} stale={stale} reload={load} busy={busy} setBusy={setBusy} />;
}

function GetCard({ onDone }: { onDone: () => Promise<void> }) {
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!normalizePhone(phone)) {
      setErr("Enter your mobile number in international format, like +61412345678.");
      return;
    }
    keyRef.current ??= crypto.randomUUID(); // reused if this submit is retried
    setBusy(true);
    try {
      await api("/card", { method: "POST", body: { phone, email: email.trim() || undefined, idempotencyKey: keyRef.current } });
      keyRef.current = null;
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't get your card.");
      if (e instanceof CardApiError && e.status === 400) keyRef.current = null;
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={card} noValidate>
      <h2 className="text-xl font-bold">Get your card</h2>
      <p className="mt-1 text-gray-600 dark:text-white/65">
        A virtual card for Apple Pay and Google Pay. No ID needed, just your mobile number.
      </p>
      <div className="mt-4">
        <label htmlFor="card-phone" className={label}>
          Mobile number
        </label>
        <input
          id="card-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+61 412 345 678"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            keyRef.current = null;
          }}
          className={input}
          required
        />
        <p className="mt-1.5 text-xs text-gray-500 dark:text-white/50">Start with + and your country code.</p>
      </div>
      <div className="mt-4">
        <label htmlFor="card-email" className={label}>
          Email <span className="font-normal text-gray-500 dark:text-white/50">(optional)</span>
        </label>
        <input
          id="card-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            keyRef.current = null;
          }}
          className={input}
        />
      </div>
      <button type="submit" disabled={busy} className={btnPrimary + " " + btnFull + " mt-5"}>
        {busy ? <Spinner /> : "Get your card"}
      </button>
      <p className="mt-3 text-xs text-gray-500 dark:text-white/50">After you get it, add at least $10 to switch it on.</p>
      <ErrorNote msg={err} />
    </form>
  );
}

function CardPanel({
  view,
  stale,
  reload,
  busy,
  setBusy,
}: {
  view: CardView;
  stale: boolean;
  reload: () => Promise<void>;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [details, setDetails] = useState<{ number: string | null; cvv: string | null; expiry: string | null } | null>(null);
  const [walletLink, setWalletLink] = useState<string | null>(null);
  const freezeKey = useRef<string | null>(null);
  const switchingOn = view.activationPending && view.firstTopupDone;
  const needsFirstTopup = view.activationPending && !view.firstTopupDone;
  const on = !view.activationPending && view.status !== "failed";

  // Poll every ~45 s while the card switches on (no webhook for this) or a top-up lands.
  useEffect(() => {
    if (!switchingOn && view.lastTopupStatus !== "processing") return;
    const t = setInterval(() => void reload(), VIBED_ACTIVATION_POLL_MS);
    return () => clearInterval(t);
  }, [switchingOn, view.lastTopupStatus, reload]);

  // Mask revealed details again after a short time.
  useEffect(() => {
    if (!details) return;
    const t = setTimeout(() => setDetails(null), VIBED_REVEAL_MS);
    return () => clearTimeout(t);
  }, [details]);
  useEffect(() => {
    if (!walletLink) return;
    const t = setTimeout(() => setWalletLink(null), 5 * 60_000);
    return () => clearTimeout(t);
  }, [walletLink]);

  const run = async (fn: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const reveal = () =>
    run(async () => {
      if (details) {
        setDetails(null);
        return;
      }
      setDetails(await api("/card/reveal", { method: "POST", body: {} }));
    });

  const toggleFreeze = () =>
    run(async () => {
      freezeKey.current ??= crypto.randomUUID();
      await api("/card/" + (view.frozen ? "unfreeze" : "freeze"), { method: "POST", body: { idempotencyKey: freezeKey.current } });
      freezeKey.current = null;
      await reload();
    });

  const addToWallet = () =>
    run(async () => {
      // Fresh link each time; held in memory only, never stored.
      const d = await api<{ walletLink: string }>("/card/wallet-code", { method: "POST", body: { idempotencyKey: crypto.randomUUID() } });
      if (isPhone()) window.location.href = d.walletLink;
      else setWalletLink(d.walletLink);
    });

  const pan = details?.number ? details.number.replace(/(\d{4})(?=\d)/g, "$1 ") : null;

  return (
    <div className="space-y-4">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
        className="relative aspect-[1.586/1] w-full max-w-md overflow-hidden rounded-3xl bg-gradient-to-br from-purple-600 via-fuchsia-600 to-indigo-700 p-5 text-white shadow-lg"
      >
        <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/15 blur-2xl" />
        <div className="flex items-start justify-between">
          <span className="text-lg font-bold tracking-tight">sol.new</span>
          <span className="rounded-full bg-black/25 px-2.5 py-1 text-xs font-semibold">
            {view.frozen ? "Frozen" : switchingOn ? "Switching on…" : needsFirstTopup ? "Needs top-up" : view.status === "failed" ? "Failed" : "Active"}
          </span>
        </div>
        <div className="absolute inset-x-5 bottom-5">
          <p className="font-mono text-[clamp(1.05rem,4.6vw,1.4rem)] tracking-[0.12em]" aria-label="Card number">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={pan ? "shown" : "masked"}
                initial={{ opacity: 0, y: 4, filter: "blur(3px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: -4, filter: "blur(3px)" }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                className="inline-block"
              >
                {pan ?? "•••• •••• •••• " + (view.last4 ?? "••••")}
              </motion.span>
            </AnimatePresence>
          </p>
          <div className="mt-2 flex items-end justify-between text-sm">
            <span>
              <span className="block text-[0.65rem] uppercase opacity-70">Balance</span>
              <span className="text-lg font-bold">{view.activationPending ? "—" : usd(view.balanceUsd)}</span>
            </span>
            <span className="text-right">
              <span className="block text-[0.65rem] uppercase opacity-70">Exp{details ? " · CVV" : ""}</span>
              <span className="font-mono font-semibold">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={details ? "shown" : "masked"}
                    initial={{ opacity: 0, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -3 }}
                    transition={{ duration: 0.16, ease: "easeOut" }}
                    className="inline-block"
                  >
                    {details?.expiry ?? view.expiry ?? "••/••"}
                    {details?.cvv ? " · " + details.cvv : ""}
                  </motion.span>
                </AnimatePresence>
              </span>
            </span>
          </div>
        </div>
      </motion.div>
      {stale && <p className="text-xs text-gray-500 dark:text-white/50">Loading your card details… showing the last known balance.</p>}

      <AnimatePresence initial={false}>
      {switchingOn && (
        <motion.div
          key="switching-on"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
          className="overflow-hidden"
        >
        <div className={card + " flex items-center gap-3"} role="status">
          <Spinner />
          <div>
            <p className="font-semibold">Switching on…</p>
            <p className="text-sm text-gray-600 dark:text-white/65">Your card switches on a few minutes after its first top-up. This page checks every minute.</p>
          </div>
        </div>
        </motion.div>
      )}
      </AnimatePresence>
      {view.status === "failed" && <ErrorNote msg="This card couldn't be switched on and was cancelled. Any money for it was refunded." />}

      {on && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button type="button" onClick={reveal} disabled={busy} className={btnSecondary}>
            {details ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
            <span className="ml-1.5">{details ? "Hide details" : "Show card details"}</span>
          </button>
          <button type="button" onClick={toggleFreeze} disabled={busy} className={btnSecondary}>
            {view.frozen ? <LockOpen size={17} aria-hidden /> : <Snowflake size={17} aria-hidden />}
            <span className="ml-1.5">{view.frozen ? "Unfreeze" : "Freeze"}</span>
          </button>
          <button type="button" onClick={addToWallet} disabled={busy || view.walletMethod === "none"} className={btnSecondary + " col-span-2 sm:col-span-1"}>
            <Smartphone size={17} aria-hidden />
            <span className="ml-1.5">Apple Pay / Google Pay</span>
          </button>
        </div>
      )}
      <ErrorNote msg={err} />

      <AnimatePresence initial={false}>
      {walletLink && (
        <motion.div
          key="wallet-qr"
          initial={{ opacity: 0, height: 0, scale: 0.98 }}
          animate={{ opacity: 1, height: "auto", scale: 1 }}
          exit={{ opacity: 0, height: 0, scale: 0.98 }}
          transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
          className="overflow-hidden"
        >
        <div className={card + " text-center"}>
          <h3 className="font-bold">Scan with your phone</h3>
          <p className="mt-1 text-sm text-gray-600 dark:text-white/65">Open your phone camera and scan to add the card to Apple Pay or Google Pay. This link is just for you and expires soon.</p>
          <div className="mt-4 inline-block rounded-2xl bg-white p-3">
            <QrCode data={walletLink} size={220} />
          </div>
          <button type="button" onClick={() => setWalletLink(null)} className={btnSecondary + " " + btnFull + " mt-3"}>
            Done
          </button>
        </div>
        </motion.div>
      )}
      </AnimatePresence>

      <TopUp view={view} onDone={reload} />
      {on && <Codes />}
      <Transactions />
    </div>
  );
}

function TopUp({ view, onDone }: { view: CardView; onDone: () => Promise<void> }) {
  const min = topupMinimum({ firstTopupDone: view.firstTopupDone, firstTopupMinUsd: view.firstTopupMinUsd });
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const processing = view.lastTopupStatus === "processing";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setNote(null);
    const check = validateTopupAmount(amount, { firstTopupDone: view.firstTopupDone, firstTopupMinUsd: view.firstTopupMinUsd });
    if (!check.ok) {
      setErr(check.error);
      return;
    }
    keyRef.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const d = await api<{ status: string; message?: string | null }>("/card/topup", {
        method: "POST",
        body: { amount: check.amount, idempotencyKey: keyRef.current },
      });
      keyRef.current = null;
      setAmount("");
      setNote(
        d.status === "completed"
          ? "Done. " + usd(check.amount) + " is on your card."
          : d.message || usd(check.amount) + " is on its way. It usually lands within a few minutes.",
      );
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Top-up failed.");
      if (e instanceof CardApiError && e.status === 400) keyRef.current = null;
    } finally {
      setBusy(false);
    }
  };

  if (view.status === "failed") return null;
  const chips = [min, 25, 50, 100].filter((v, i, a) => a.indexOf(v) === i && v >= min);
  return (
    <form onSubmit={submit} className={card} noValidate>
      <h3 className="text-lg font-bold">{view.firstTopupDone ? "Top up" : "Switch on your card"}</h3>
      <p className="mt-1 text-sm text-gray-600 dark:text-white/65">
        {view.firstTopupDone ? "Minimum " + usd(min) + "." : "Add at least " + usd(min) + ". Your card switches on a few minutes later."}
      </p>
      <label htmlFor="topup-amount" className={label + " mt-4"}>
        Amount
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base text-gray-500 dark:text-white/50">$</span>
        <input
          id="topup-amount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder={String(min)}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            keyRef.current = null;
          }}
          className={input + " pl-8 pr-14"}
        />
        <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-gray-500 dark:text-white/50">USD</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {chips.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => {
              setAmount(String(v));
              keyRef.current = null;
            }}
            className="min-h-[44px] rounded-full border border-black/15 px-4 text-sm font-semibold dark:border-white/15"
          >
            {usd(v).replace(".00", "")}
          </button>
        ))}
      </div>
      <button type="submit" disabled={busy || processing} className={btnPrimary + " " + btnFull + " mt-4"}>
        {busy ? <Spinner /> : processing ? "Top-up landing…" : "Top up"}
      </button>
      <AnimatePresence initial={false}>
      {note && (
        <motion.p
          key="topup-note"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          role="status"
          className="mt-3 rounded-2xl border border-green-500/25 bg-green-500/[0.06] px-4 py-3 text-sm font-medium text-green-700 dark:text-green-300"
        >
          {note}
        </motion.p>
      )}
      </AnimatePresence>
      <ErrorNote msg={err} />
    </form>
  );
}

type Code = { code: string; kind: string; receivedAt: string | null };

function Codes() {
  const [codes, setCodes] = useState<Code[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    setErr(null);
    try {
      setCodes((await api<{ codes: Code[] }>("/card/codes")).codes ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't load codes.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={card} aria-labelledby="codes-h">
      <div className="flex items-center justify-between gap-3">
        <h3 id="codes-h" className="text-lg font-bold">
          Verification codes
        </h3>
        <button type="button" onClick={load} disabled={busy} className={btnSecondary} aria-label="Refresh codes">
          {busy ? <Spinner /> : <RefreshCw size={17} aria-hidden />}
          <span className="ml-1.5">{codes ? "Refresh" : "Show"}</span>
        </button>
      </div>
      <p className="mt-1 text-sm text-gray-600 dark:text-white/65">Codes for online payment checks from the last 30 minutes.</p>
      <AnimatePresence initial={false}>
      {codes && (
        <motion.div
          key="codes-list"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
          className="overflow-hidden"
        >
      {codes.length === 0 && <p className="mt-3 text-sm text-gray-500 dark:text-white/50">No codes right now.</p>}
      {codes.length > 0 && (
        <ul className="mt-3 space-y-2">
          {codes.map((c, i) => (
            <motion.li
              key={i}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: "easeOut", delay: Math.min(i, 5) * 0.03 }}
              className="flex items-center justify-between rounded-2xl bg-black/[0.03] px-4 py-3 dark:bg-white/[0.05]"
            >
              <span className="font-mono text-xl font-bold tracking-[0.2em]">{c.code}</span>
              <span className="text-right text-xs text-gray-500 dark:text-white/50">
                {c.kind === "payment_3ds" ? "Online payment" : c.kind}
                {c.receivedAt ? <span className="block">{new Date(c.receivedAt).toLocaleTimeString()}</span> : null}
              </span>
            </motion.li>
          ))}
        </ul>
      )}
        </motion.div>
      )}
      </AnimatePresence>
      <ErrorNote msg={err} />
    </section>
  );
}

function Transactions() {
  const [txns, setTxns] = useState<CardTxn[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ transactions: CardTxn[] }>("/card/transactions")
      .then((d) => setTxns(d.transactions))
      .catch((e) => {
        setTxns([]);
        setErr(e instanceof Error ? e.message : null);
      });
  }, []);
  return (
    <section className={card} aria-labelledby="txn-h">
      <h3 id="txn-h" className="text-lg font-bold">
        Activity
      </h3>
      {txns === null ? (
        <div className="mt-3 space-y-3">
          <AddressSkeleton label="Loading activity" />
          <AddressSkeleton label="Loading activity" />
        </div>
      ) : txns.length === 0 ? (
        <p className="mt-2 text-sm text-gray-500 dark:text-white/50">{err && !/switched on|ready/i.test(err) ? err : "No activity yet."}</p>
      ) : (
        <ul className="mt-2 divide-y divide-black/5 dark:divide-white/10">
          {txns.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">{t.description}</span>
                <span className="block text-xs text-gray-500 dark:text-white/50">
                  {t.date ? new Date(t.date).toLocaleString() : ""}
                  {t.declineReason ? " · Declined: " + t.declineReason : t.status && t.status !== "success" ? " · " + t.status : ""}
                </span>
              </span>
              <span className={"shrink-0 font-semibold " + (t.amountUsd < 0 ? "" : "text-green-600 dark:text-green-400")}>
                {t.amountUsd > 0 ? "+" : ""}
                {usd(t.amountUsd)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
