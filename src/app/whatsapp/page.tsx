"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import bs58 from "bs58";
import nacl from "tweetnacl";
import {
  ArrowRight,
  Check,
  Copy,
  Gift,
  KeyRound,
  Link2,
  MessageCircle,
  Rocket,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { ensureDocumentFocusForPasskey, getPasskeyKeypair } from "@/lib/passkey-wallet";
import { parseSolanaAddress } from "@/lib/solana-address";

interface LinkInfo {
  ok: boolean;
  maskedPhone?: string;
  expiresAt?: number;
  error?: string;
}

const COMMANDS = [
  { cmd: "menu", desc: "Open interactive quick-reply buttons" },
  { cmd: "wallet", desc: "Check live SOL, USDC & SPL token balances" },
  { cmd: "receive", desc: "Get your Solana address & shareable pay link" },
  { cmd: "send 0.25 SOL to <address>", desc: "Generate a one-tap passkey send link" },
  { cmd: "gift 5 USDC", desc: "Pre-fill a gift link (SOL, USDC, SPL, Core & cNFTs)" },
  { cmd: "claim", desc: "Claim any sol.new gift link with 0 SOL gas" },
  { cmd: "launch MoonCat $MCAT", desc: "0 SOL sponsored Meteora Curve launch (attach an image!)" },
];

const PILLARS = [
  {
    icon: Wallet,
    title: "Wallet & Send",
    description:
      "Link your sol.new passkey wallet once, check live mainnet SOL & USDC balances in chat, share pay links, and tap pre-filled send links signed safely by your passkey.",
    accent: "from-[#7c3aed]/25 to-[#8b5cf6]/5 border-[#8b5cf6]/30",
    iconColor: "text-[#c4b5fd]",
  },
  {
    icon: Gift,
    title: "Gifts & Claims",
    description:
      "Type gift 0.1 SOL or gift 5 USDC to generate a one-tap gift link for SOL, SPL tokens, and NFTs (including Metaplex Core & cNFTs), or claim links with 0 SOL gas.",
    accent: "from-[#25D366]/20 to-[#25D366]/5 border-[#25D366]/30",
    iconColor: "text-[#86efac]",
  },
  {
    icon: Rocket,
    title: "Meteora Curve Launches",
    description:
      "Send launch MyCoin $MYC (with an optional photo) to preview and launch a live Solana token on Meteora Curve (Config v3) for 0 SOL via Solana v1 transactions.",
    accent: "from-[#a855f7]/25 to-[#7c3aed]/5 border-[#a855f7]/30",
    iconColor: "text-[#e9d5ff]",
  },
];

function shortAddr(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

export default function WhatsAppPage() {
  const { publicKey, connect, walletKind } = useWallet();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null);
  const [checkingToken, setCheckingToken] = useState(false);

  const [manualAddress, setManualAddress] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [linkedResult, setLinkedResult] = useState<{
    walletAddress: string;
    maskedPhone: string;
    verified: boolean;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const waNumber = useMemo(() => {
    const raw = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "";
    return raw.replace(/[^\d]/g, "");
  }, []);

  const waHref = waNumber ? `https://wa.me/${waNumber}?text=menu` : null;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const token = (sp.get("link") || "").trim();
    if (!token) return;
    setLinkToken(token);
    setCheckingToken(true);
    fetch(`/api/whatsapp/link?token=${encodeURIComponent(token)}`)
      .then((r) => r.json() as Promise<LinkInfo>)
      .then((data) => setLinkInfo(data))
      .catch(() => setLinkInfo({ ok: false, error: "Could not verify link token. Try again." }))
      .finally(() => setCheckingToken(false));
  }, []);

  const submitLink = useCallback(
    async (walletAddress: string, opts?: { signWithPasskey?: boolean }) => {
      if (!linkToken) return;
      setSubmitting(true);
      setSubmitError(null);

      try {
        let signature: string | undefined;
        let message: string | undefined;

        if (opts?.signWithPasskey && walletKind === "passkey") {
          message = `Link sol.new wallet ${walletAddress} to WhatsApp (token: ${linkToken})`;
          await ensureDocumentFocusForPasskey();
          const kp = await getPasskeyKeypair(walletAddress);
          if (kp) {
            const sigBytes = nacl.sign.detached(new TextEncoder().encode(message), kp.keypair.secretKey);
            signature = bs58.encode(sigBytes);
          }
        }

        const res = await fetch("/api/whatsapp/link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: linkToken,
            walletAddress,
            ...(signature && message ? { signature, message } : {}),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          walletAddress?: string;
          maskedPhone?: string;
          verified?: boolean;
          error?: string;
        };

        if (!res.ok || !data.ok || !data.walletAddress) {
          setSubmitError(data.error || "Could not link wallet. Try again.");
          return;
        }

        setLinkedResult({
          walletAddress: data.walletAddress,
          maskedPhone: data.maskedPhone || linkInfo?.maskedPhone || "WhatsApp",
          verified: Boolean(data.verified),
        });
      } catch (e) {
        setSubmitError(e instanceof Error ? e.message : "Could not link wallet. Try again.");
      } finally {
        setSubmitting(false);
      }
    },
    [linkToken, linkInfo?.maskedPhone, walletKind],
  );

  const handleConnectAndLink = useCallback(
    async (createNew = false) => {
      setSubmitError(null);
      const addr = publicKey || (await connect(createNew ? { createNew: true } : {}));
      if (!addr) return;
      await submitLink(addr, { signWithPasskey: true });
    },
    [publicKey, connect, submitLink],
  );

  const handleManualSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const valid = parseSolanaAddress(manualAddress)?.toBase58() ?? null;
      if (!valid) {
        setSubmitError("Enter a valid Solana wallet address.");
        return;
      }
      await submitLink(valid, { signWithPasskey: false });
    },
    [manualAddress, submitLink],
  );

  const copyCommand = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd((cur) => (cur === cmd ? null : cur)), 1500);
  };

  return (
    <div className="min-h-screen bg-[#07060b] text-white selection:bg-[#7c3aed]/40">
      <Navbar />

      <main className="mx-auto max-w-4xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
        {/* Top ambient glow */}
        <div className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(124,58,237,0.22),transparent_65%)]" />

        {/* Wallet Link Flow when ?link=<token> is present */}
        {linkToken && (
          <section className="mb-10 rounded-3xl border border-white/[0.12] bg-[#0f0d17]/95 p-6 shadow-[0_0_60px_rgba(124,58,237,0.14)] sm:p-8">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#25D366]/40 bg-[#25D366]/15 text-[#86efac]">
                <Link2 className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                  Link your wallet to WhatsApp
                </h1>
                <p className="text-sm text-white/60">
                  {linkInfo?.maskedPhone
                    ? `Connecting WhatsApp ${linkInfo.maskedPhone} to sol.new`
                    : "One-tap passkey wallet linking for sol.new on WhatsApp"}
                </p>
              </div>
            </div>

            {checkingToken ? (
              <div className="flex items-center gap-3 py-8 text-sm text-white/70">
                <Spinner />
                <span>Checking link token…</span>
              </div>
            ) : linkedResult ? (
              <div className="rounded-2xl border border-[#25D366]/35 bg-[#25D366]/10 p-5">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#25D366]/20 text-[#86efac]">
                    <Check className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-white">Wallet linked to WhatsApp</h2>
                      {linkedResult.verified && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#8b5cf6]/50 bg-[#7c3aed]/20 px-2.5 py-0.5 text-xs font-medium text-[#c4b5fd]">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Passkey signed
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-white/75">
                      <span className="font-mono text-white">{shortAddr(linkedResult.walletAddress)}</span> is now
                      bound to <span className="text-white">{linkedResult.maskedPhone}</span>. Head back to WhatsApp
                      and send <span className="font-semibold text-white">wallet</span> to check your balance.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-3">
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 text-sm font-semibold text-[#062110] transition hover:brightness-110"
                        >
                          <MessageCircle className="h-4 w-4" />
                          Back to WhatsApp
                        </a>
                      )}
                      <Link
                        href="/wallet"
                        className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#151221] px-4 py-2.5 text-sm font-medium text-white/90 transition hover:border-white/25"
                      >
                        Open Wallet
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            ) : linkInfo && !linkInfo.ok ? (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
                {linkInfo.error || "This link token is invalid or expired. Send 'link' in WhatsApp for a fresh one."}
              </div>
            ) : (
              <div className="space-y-5">
                {publicKey ? (
                  <div className="rounded-2xl border border-white/[0.1] bg-[#151221] p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="text-xs uppercase tracking-wider text-white/50">Active sol.new wallet</div>
                        <div className="mt-0.5 font-mono text-sm text-white">{shortAddr(publicKey)}</div>
                      </div>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitLink(publicKey, { signWithPasskey: walletKind === "passkey" })}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7c3aed] to-[#8b5cf6] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_0_24px_rgba(124,58,237,0.45)] transition hover:brightness-110 disabled:opacity-60"
                      >
                        {submitting ? <Spinner /> : <ShieldCheck className="h-4 w-4" />}
                        {walletKind === "passkey" ? "Sign & Link Passkey Wallet" : "Link Connected Wallet"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleConnectAndLink(false)}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7c3aed] to-[#8b5cf6] px-5 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(124,58,237,0.45)] transition hover:brightness-110 disabled:opacity-60"
                    >
                      <KeyRound className="h-4 w-4" />
                      Sign in with Passkey &amp; Link
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleConnectAndLink(true)}
                      className="inline-flex items-center gap-2 rounded-xl border border-white/[0.14] bg-[#151221] px-5 py-3 text-sm font-semibold text-white/90 transition hover:border-[#8b5cf6]/60 disabled:opacity-60"
                    >
                      Create Passkey Wallet
                    </button>
                  </div>
                )}

                <div className="border-t border-white/[0.08] pt-4">
                  <form onSubmit={handleManualSubmit} className="space-y-2.5">
                    <label className="block text-xs font-medium text-white/60">
                      Or paste any Solana address (watch-only)
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={manualAddress}
                        onChange={(e) => setManualAddress(e.target.value)}
                        placeholder="Solana public key (base58)"
                        className="flex-1 rounded-xl border border-white/[0.1] bg-[#151221] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-white/30 focus:border-[#8b5cf6] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={submitting || !manualAddress.trim()}
                        className="rounded-xl border border-white/[0.14] bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.12] disabled:opacity-50"
                      >
                        Link Address
                      </button>
                    </div>
                  </form>
                </div>

                {submitError && (
                  <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
                    {submitError}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {/* Hero */}
        <section className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[#0f0d17] p-7 sm:p-10">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#7c3aed]/25 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-12 h-64 w-64 rounded-full bg-[#25D366]/12 blur-3xl" />

          <div className="relative">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#25D366]/40 bg-[#25D366]/12 px-3.5 py-1 text-xs font-semibold text-[#86efac]">
              <span className="h-2 w-2 rounded-full bg-[#25D366]" />
              Official Meta WhatsApp Cloud API
            </div>

            <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
              sol.new on <span className="bg-gradient-to-r from-[#a78bfa] via-[#c4b5fd] to-[#86efac] bg-clip-text text-transparent">WhatsApp</span>
            </h1>

            <p className="mt-4 max-w-2xl text-base leading-relaxed text-white/70 sm:text-lg">
              Your Solana passkey wallet, gift links, and 0 SOL Meteora Curve token launches — right inside WhatsApp
              chat. No seed phrases, no browser extensions.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              {waHref ? (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-2xl bg-[#25D366] px-6 py-3.5 text-sm font-bold text-[#052010] shadow-[0_0_28px_rgba(37,211,102,0.35)] transition hover:brightness-110"
                >
                  <MessageCircle className="h-4 w-4" />
                  Open in WhatsApp
                </a>
              ) : (
                <span className="inline-flex items-center gap-2 rounded-2xl border border-[#25D366]/35 bg-[#25D366]/10 px-5 py-3 text-sm font-semibold text-[#86efac]">
                  <MessageCircle className="h-4 w-4" />
                  Webhook live — connect Meta WhatsApp number to activate chat button
                </span>
              )}

              <Link
                href="/gift"
                className="inline-flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#151221] px-5 py-3.5 text-sm font-semibold text-white/90 transition hover:border-[#8b5cf6]/50"
              >
                Try Gifts on Web
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>

        {/* Three v1 pillars */}
        <section className="mt-8 grid gap-4 sm:grid-cols-3">
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className={`rounded-2xl border bg-gradient-to-b p-5 ${item.accent}`}
              >
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-[#0f0d17]">
                  <Icon className={`h-5 w-5 ${item.iconColor}`} />
                </div>
                <h2 className="text-base font-bold text-white">{item.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-white/68">{item.description}</p>
              </div>
            );
          })}
        </section>

        {/* Command cheat sheet */}
        <section className="mt-8 rounded-3xl border border-white/[0.1] bg-[#0f0d17] p-6 sm:p-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-white">WhatsApp Commands</h2>
              <p className="text-sm text-white/55">Send any of these in chat or tap the quick-reply buttons.</p>
            </div>
            <span className="rounded-full border border-white/[0.1] bg-[#151221] px-3 py-1 text-xs font-medium text-white/65">
              Tap any command to copy
            </span>
          </div>

          <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151221]/80">
            {COMMANDS.map((row) => (
              <button
                key={row.cmd}
                type="button"
                onClick={() => copyCommand(row.cmd)}
                className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition hover:bg-white/[0.04]"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold text-[#c4b5fd]">{row.cmd}</div>
                  <div className="mt-0.5 text-xs text-white/60 sm:text-sm">{row.desc}</div>
                </div>
                <span className="shrink-0 text-white/45">
                  {copiedCmd === row.cmd ? (
                    <Check className="h-4 w-4 text-[#86efac]" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </span>
              </button>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
