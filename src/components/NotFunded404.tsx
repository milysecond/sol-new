"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Home, Rocket, Sparkles } from "lucide-react";

/** Witty status lines cycled by the "Shake wallet" gag. Purely for fun. */
export const NOT_FUNDED_QUIPS = [
  "Insufficient rent for this route.",
  "Error: 0 lamports found.",
  "Dev wallet says no.",
  "Try launching a curve instead.",
  "This page was never funded. Not even once.",
  "Searched 1,000,000 lamports. Found dust.",
  "Airdrop request rejected: vibes only.",
  "Route rugged by a typo.",
] as const;

const IDLE_LINE = "We turned this wallet upside down. Nothing fell out.";

type Particle = { id: number; dx: number; dy: number; rot: number; delay: number; kind: "coin" | "dust" };

export function NotFunded404() {
  const [shakes, setShakes] = useState(0);
  const [line, setLine] = useState<string>(IDLE_LINE);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [shaking, setShaking] = useState(false);
  const nextId = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const shake = useCallback(() => {
    setShakes((n) => {
      const next = n + 1;
      setLine(NOT_FUNDED_QUIPS[(next - 1) % NOT_FUNDED_QUIPS.length]);
      return next;
    });
    setShaking(true);
    timers.current.push(setTimeout(() => setShaking(false), 700));

    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;

    const burst: Particle[] = Array.from({ length: 9 }, (_, i) => ({
      id: nextId.current++,
      dx: (i - 4) * 26 + (Math.random() * 16 - 8),
      dy: 60 + Math.random() * 70,
      rot: Math.random() * 540 - 270,
      delay: Math.random() * 120,
      kind: i % 3 === 2 ? "dust" : "coin",
    }));
    setParticles((p) => [...p, ...burst]);
    const ids = new Set(burst.map((b) => b.id));
    timers.current.push(
      setTimeout(() => setParticles((p) => p.filter((x) => !ids.has(x.id))), 1500),
    );
  }, []);

  // Fake "lamports recovered" counter: always 0, but formatted with commas.
  const recovered = (0).toLocaleString("en-US");

  return (
    <div className="nf-root space-y-7 max-w-lg w-full">
      <style>{CSS}</style>

      {/* Illustration: empty wallet tipped upside down */}
      <div className="relative mx-auto h-52 sm:h-60 w-full max-w-xs select-none" aria-hidden="true">
        <div className="nf-glow absolute inset-x-6 top-6 bottom-6 rounded-full" />

        {/* floating moth */}
        <svg className="nf-moth absolute right-4 top-2 w-9 h-9" viewBox="0 0 40 40">
          <g className="nf-wing-l">
            <ellipse cx="13" cy="18" rx="10" ry="7" fill="#c084fc" opacity="0.85" transform="rotate(-25 13 18)" />
            <ellipse cx="15" cy="26" rx="6" ry="4" fill="#a855f7" opacity="0.7" transform="rotate(20 15 26)" />
          </g>
          <g className="nf-wing-r">
            <ellipse cx="27" cy="18" rx="10" ry="7" fill="#fdba74" opacity="0.85" transform="rotate(25 27 18)" />
            <ellipse cx="25" cy="26" rx="6" ry="4" fill="#f97316" opacity="0.7" transform="rotate(-20 25 26)" />
          </g>
          <ellipse cx="20" cy="21" rx="2.2" ry="7" fill="#6b7280" />
          <path d="M19 15 Q16 10 13 9 M21 15 Q24 10 27 9" stroke="#6b7280" strokeWidth="1" fill="none" strokeLinecap="round" />
        </svg>

        {/* ambient dust */}
        <span className="nf-dust nf-dust-a absolute left-10 bottom-12" />
        <span className="nf-dust nf-dust-b absolute right-12 bottom-16" />
        <span className="nf-dust nf-dust-c absolute left-1/2 bottom-8" />

        {/* ambient falling coins */}
        <Coin className="nf-fall nf-fall-a absolute left-[38%] top-[58%]" />
        <Coin className="nf-fall nf-fall-b absolute left-[54%] top-[60%]" />

        <button
          type="button"
          onClick={shake}
          aria-label="Shake the empty wallet"
          className={"nf-wallet absolute left-1/2 top-4 -translate-x-1/2 cursor-pointer bg-transparent border-0 p-0 " + (shaking ? "nf-shaking" : "")}
        >
          <svg viewBox="0 0 200 170" className="w-44 h-40 sm:w-52 sm:h-44 drop-shadow-xl">
            <defs>
              <linearGradient id="nf-body" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#a855f7" />
                <stop offset="1" stopColor="#6d28d9" />
              </linearGradient>
              <linearGradient id="nf-flap" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#fb923c" />
                <stop offset="1" stopColor="#f97316" />
              </linearGradient>
            </defs>
            {/* upside-down wallet: opening faces down */}
            <g transform="rotate(180 100 85)">
              <rect x="28" y="38" width="144" height="100" rx="18" fill="url(#nf-body)" />
              <rect x="36" y="46" width="128" height="84" rx="13" fill="#000" opacity="0.12" />
              <path d="M28 56 Q28 38 46 38 L154 38 Q172 38 172 56 L172 70 L28 70 Z" fill="#7c3aed" opacity="0.55" />
              <rect x="124" y="74" width="56" height="34" rx="12" fill="url(#nf-flap)" />
              <circle cx="146" cy="91" r="6" fill="#fff7ed" />
              {/* sad-but-cute face */}
              <circle cx="78" cy="98" r="4" fill="#f5f3ff" />
              <circle cx="106" cy="98" r="4" fill="#f5f3ff" />
              <path d="M82 118 Q92 111 102 118" stroke="#f5f3ff" strokeWidth="3" fill="none" strokeLinecap="round" />
            </g>
          </svg>
        </button>

        {/* click-spawned particles */}
        {particles.map((p) => (
          <span
            key={p.id}
            className={"nf-particle absolute left-1/2 top-[62%] " + (p.kind === "dust" ? "nf-particle-dust" : "")}
            style={{
              ["--dx" as string]: p.dx + "px",
              ["--dy" as string]: p.dy + "px",
              ["--rot" as string]: p.rot + "deg",
              animationDelay: p.delay + "ms",
            }}
          >
            {p.kind === "coin" ? <Coin className="w-5 h-5" /> : null}
          </span>
        ))}
      </div>

      <div className="space-y-3">
        <h1 className="text-5xl sm:text-7xl font-bold tracking-tight leading-none">
          <span className="nf-digit inline-block text-purple-400" style={{ animationDelay: "0ms" }}>4</span>
          <span className="nf-digit inline-block text-orange-400" style={{ animationDelay: "120ms" }}>0</span>
          <span className="nf-digit inline-block text-purple-400" style={{ animationDelay: "240ms" }}>4</span>{" "}
          <span className="block mt-2 text-4xl sm:text-6xl bg-gradient-to-r from-purple-400 via-fuchsia-400 to-orange-400 bg-clip-text text-transparent">
            Not Funded
          </span>
        </h1>

        <div className="inline-flex items-center gap-2 rounded-full border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] px-3 py-1 text-xs sm:text-sm font-mono text-gray-600 dark:text-white/60">
          <span className="nf-blink inline-block w-1.5 h-1.5 rounded-full bg-orange-400" />
          Balance: <span className="tabular-nums">0.000000 SOL</span>
        </div>

        <p className="min-h-[1.5rem] text-base sm:text-lg text-gray-600 dark:text-white/60" role="status" aria-live="polite">
          {line}
        </p>
        {shakes > 0 && (
          <p className="text-xs text-gray-400 dark:text-white/30">
            Shakes: {shakes.toLocaleString("en-US")} · Lamports recovered: {recovered}
          </p>
        )}
      </div>

      <div className="flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={shake}
          className="inline-flex items-center gap-2 rounded-full border border-orange-400/40 bg-orange-500/10 hover:bg-orange-500/15 px-5 py-2.5 text-sm font-semibold text-orange-500 dark:text-orange-400 transition active:scale-95"
        >
          <Sparkles className="w-4 h-4" />
          Shake wallet
        </button>

        <div className="grid grid-cols-2 gap-2 w-full max-w-sm pt-1">
          <Link
            href="/create"
            className="group flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-purple-500 hover:bg-purple-600 text-white font-semibold text-sm transition active:scale-95"
          >
            <Rocket className="w-4 h-4" />
            Launch a token
            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
          </Link>
          <Link
            href="/"
            className="flex items-center justify-center gap-2 py-3.5 rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.03] hover:bg-black/[0.07] dark:hover:bg-white/[0.07] font-semibold text-sm text-gray-800 dark:text-white/80 transition active:scale-95"
          >
            <Home className="w-4 h-4" />
            Home
          </Link>
        </div>
      </div>

      <p className="text-xs text-gray-400 dark:text-white/30">
        sol<span className="text-purple-400">.new</span> · Create anything on Solana
      </p>
    </div>
  );
}

function Coin({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={"w-5 h-5 " + className}>
      <circle cx="12" cy="12" r="10" fill="#fbbf24" stroke="#f59e0b" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="6.5" fill="none" stroke="#fde68a" strokeWidth="1.2" />
      <path d="M8.5 10h7M8.5 12.5h7M8.5 15h7" stroke="#92400e" strokeWidth="1.1" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

const CSS = `
.nf-glow { background: radial-gradient(closest-side, rgba(168,85,247,0.28), rgba(249,115,22,0.10) 60%, transparent 100%); filter: blur(6px); animation: nf-pulse 4s ease-in-out infinite; }
.nf-wallet { transform-origin: 50% 40%; animation: nf-tip 6s ease-in-out infinite; }
.nf-wallet.nf-shaking { animation: nf-shake 0.7s ease-in-out; }
.nf-moth { animation: nf-moth 7s ease-in-out infinite; }
.nf-wing-l { transform-origin: 20px 21px; animation: nf-flap-l 0.28s ease-in-out infinite alternate; }
.nf-wing-r { transform-origin: 20px 21px; animation: nf-flap-r 0.28s ease-in-out infinite alternate; }
.nf-dust { width: 6px; height: 6px; border-radius: 9999px; background: rgba(168,85,247,0.45); }
.nf-dust-a { animation: nf-dust 3.2s ease-out infinite; }
.nf-dust-b { animation: nf-dust 3.8s ease-out 0.9s infinite; width: 4px; height: 4px; background: rgba(249,115,22,0.5); }
.nf-dust-c { animation: nf-dust 4.4s ease-out 1.7s infinite; width: 5px; height: 5px; }
.nf-fall { opacity: 0; }
.nf-fall-a { animation: nf-fall 3.6s ease-in 0.4s infinite; }
.nf-fall-b { animation: nf-fall 3.6s ease-in 2.1s infinite; }
.nf-digit { animation: nf-bounce 2.8s ease-in-out infinite; }
.nf-blink { animation: nf-blink 1.4s ease-in-out infinite; }
.nf-particle { animation: nf-burst 1.3s cubic-bezier(.2,.7,.3,1) forwards; pointer-events: none; }
.nf-particle-dust { width: 8px; height: 8px; border-radius: 9999px; background: rgba(192,132,252,0.7); }

@keyframes nf-tip {
  0%, 100% { transform: translate(-50%, 0) rotate(-8deg); }
  50% { transform: translate(-50%, -8px) rotate(10deg); }
}
@keyframes nf-shake {
  0%, 100% { transform: translate(-50%, 0) rotate(0); }
  15% { transform: translate(calc(-50% - 10px), 2px) rotate(-16deg); }
  30% { transform: translate(calc(-50% + 10px), -2px) rotate(16deg); }
  45% { transform: translate(calc(-50% - 8px), 2px) rotate(-12deg); }
  60% { transform: translate(calc(-50% + 8px), 0) rotate(12deg); }
  75% { transform: translate(calc(-50% - 4px), 0) rotate(-6deg); }
}
@keyframes nf-moth {
  0%, 100% { transform: translate(0, 0) rotate(-6deg); }
  25% { transform: translate(-18px, 14px) rotate(8deg); }
  50% { transform: translate(-40px, -6px) rotate(-4deg); }
  75% { transform: translate(-14px, 20px) rotate(6deg); }
}
@keyframes nf-flap-l { from { transform: scaleX(1); } to { transform: scaleX(0.35); } }
@keyframes nf-flap-r { from { transform: scaleX(1); } to { transform: scaleX(0.35); } }
@keyframes nf-dust {
  0% { transform: translateY(0) scale(0.6); opacity: 0; }
  20% { opacity: 0.9; }
  100% { transform: translateY(46px) scale(1.6); opacity: 0; }
}
@keyframes nf-fall {
  0% { transform: translateY(0) rotate(0); opacity: 0; }
  10% { opacity: 1; }
  100% { transform: translateY(70px) rotate(220deg); opacity: 0; }
}
@keyframes nf-bounce {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-6px); }
}
@keyframes nf-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.25; } }
@keyframes nf-pulse { 0%, 100% { opacity: 0.7; transform: scale(1); } 50% { opacity: 1; transform: scale(1.05); } }
@keyframes nf-burst {
  0% { transform: translate(-50%, 0) rotate(0) scale(0.4); opacity: 0; }
  15% { opacity: 1; }
  100% { transform: translate(calc(-50% + var(--dx)), var(--dy)) rotate(var(--rot)) scale(1); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .nf-root *, .nf-root *::before, .nf-root *::after { animation: none !important; }
  .nf-fall, .nf-particle { display: none; }
}
`;
