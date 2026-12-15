"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ClipboardPaste, ExternalLink, FlaskConical, Loader2, ListOrdered, RotateCcw, Search, X } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { btnPrimary, btnSecondary, btnUtility } from "@/lib/ui-buttons";
import {
  CURVE,
  INITIAL_POOL,
  SLIDERS,
  buy,
  clampLog,
  curveModel,
  fmt,
  freshPool,
  fromSlider,
  inputFmt,
  parseNum,
  pct,
  project,
  quoteUsdOf,
  usd,
  withMode,
  withQuote,
  type Field,
  type Mode,
  type Pool,
  type Quote,
  type Solved,
} from "@/lib/amm-demo";

type LoadedPool = {
  mint: string;
  symbol: string;
  name: string | null;
  pool: string;
  dex: string;
  labels: string[];
  constantProduct: boolean;
  quoteSymbol: string;
  quoteUsd: number;
  supply: number;
  tokensInPool: number;
  quoteInPool: number;
  url: string;
};

function ceilLog(n: number, floor: number) {
  if (!Number.isFinite(n) || n <= 0) return floor;
  return Math.min(15, Math.max(floor, Math.ceil(Math.log10(n) * 100) / 100));
}

function dexLabel(dex: string, labels: string[]) {
  const name = dex ? dex.charAt(0).toUpperCase() + dex.slice(1) : "Pool";
  return labels.length ? `${name} ${labels.join(" ")}` : name;
}

const card =
  "rounded-3xl border border-black/10 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-white/[0.03] sm:p-6";
const inner = "rounded-2xl border border-black/10 bg-black/[0.02] dark:border-white/10 dark:bg-white/[0.03]";

const seg =
  "inline-flex items-center justify-center rounded-full touch-manipulation select-none whitespace-normal text-center leading-tight transition active:scale-[0.98] cursor-pointer min-h-11 px-4 text-[0.95rem] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500";
const segOn = `${seg} bg-white text-gray-900 shadow-sm ring-1 ring-black/10 dark:bg-white dark:text-black dark:ring-white`;
const segOff = `${seg} text-gray-600 hover:text-gray-900 dark:text-white/60 dark:hover:text-white`;
const segTrack = "grid grid-cols-2 gap-1 rounded-full bg-black/[0.05] p-1 dark:bg-white/[0.08]";

const numInput =
  "h-12 w-full min-w-0 rounded-xl border border-black/10 bg-white px-3.5 text-base font-semibold tabular-nums text-gray-900 transition focus:border-purple-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-500 dark:border-white/15 dark:bg-black/40 dark:text-white sm:w-[13em]";
const fieldRow = "flex flex-col gap-2 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-1.5";
const fieldLabel = "min-w-0 font-medium leading-snug sm:flex-1";
const suffixCls =
  "pointer-events-none absolute right-3.5 top-1/2 max-w-[40%] -translate-y-1/2 truncate text-sm font-medium text-gray-500 dark:text-white/50";
const NUM_PATTERN = "[0-9.,]*";
const numBad = "border-red-500 underline decoration-wavy decoration-2 underline-offset-4 dark:border-red-400";

const alertBox =
  "mt-3 flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[0.9rem] font-medium text-amber-800 dark:text-amber-300";

const Tips = createContext<{ openId: string | null; toggle: (id: string) => void }>({
  openId: null,
  toggle: () => {},
});

function Tip({ id, text, children }: { id: string; text: string; children: ReactNode }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const { openId, toggle } = useContext(Tips);
  const open = openId === id;
  const [hover, setHover] = useState(false);
  const shown = open || hover;
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  useEffect(() => {
    if (!shown) return;
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(260, window.innerWidth - 32);
      const height = tipRef.current?.offsetHeight ?? 64;
      let left = r.left;
      if (left + width > window.innerWidth - 16) left = window.innerWidth - width - 16;
      if (left < 16) left = 16;
      let top = r.top - 8 - height;
      if (top < 8) top = r.bottom + 8;
      setPos({ left, top, width });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [shown]);

  return (
    <span
      className="inline"
      onMouseEnter={() => {
        if (window.matchMedia("(hover: hover)").matches) setHover(true);
      }}
      onMouseLeave={() => setHover(false)}
    >
      <button
        ref={btnRef}
        type="button"
        aria-describedby={id}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggle(id);
        }}
        className="inline cursor-help border-b-2 border-dotted border-purple-500 bg-transparent p-0 font-[inherit] text-inherit focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
      >
        {children}
      </button>
      <span
        ref={tipRef}
        id={id}
        role="tooltip"
        style={{
          position: "fixed",
          left: pos?.left ?? 16,
          top: shown && pos ? pos.top : 0,
          width: pos?.width,
          maxWidth: "min(260px, calc(100vw - 2rem))",
          visibility: shown && pos ? "visible" : "hidden",
          zIndex: 40,
        }}
        className="pointer-events-none rounded-xl bg-black px-3 py-2 text-left text-[13px] shadow-lg font-normal leading-snug text-white dark:bg-white dark:text-black"
      >
        {text}
      </span>
    </span>
  );
}

/** Full-width amount field with the unit shown inside the field on the right. */
function AmountField({
  id,
  value,
  suffix,
  prefix,
  bad: isBad,
  onValue,
  onDone,
}: {
  id: string;
  value: string;
  suffix?: string;
  prefix?: string;
  bad?: boolean;
  onValue: (v: string) => void;
  onDone: () => void;
}) {
  return (
    <div className="relative w-full sm:w-auto">
      {prefix ? (
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-gray-500 dark:text-white/50">
          {prefix}
        </span>
      ) : null}
      <input
        id={id}
        className={`${numInput} ${prefix ? "!pl-8" : ""} ${suffix ? "!pr-16" : ""} ${isBad ? numBad : ""}`}
        type="text"
        inputMode="decimal"
        pattern={NUM_PATTERN}
        enterKeyHint="done"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={isBad || undefined}
        value={value}
        onChange={(e) => onValue(e.target.value)}
        onBlur={onDone}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {suffix ? (
        <span className={suffixCls} aria-hidden>
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

function Step({ n, kicker, title, sub, id }: { n: ReactNode; kicker: string; title: string; sub?: string; id: string }) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <span
        aria-hidden
        className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-purple-500/10 text-sm font-bold text-purple-600 dark:bg-purple-400/15 dark:text-purple-300"
      >
        {n}
      </span>
      <div className="min-w-0">
        <p className="text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-gray-500 dark:text-white/45">{kicker}</p>
        <h2 id={id} className="text-xl font-bold tracking-tight sm:text-2xl">
          {title}
        </h2>
        {sub ? <p className="mt-1 text-[0.92rem] leading-snug text-gray-500 dark:text-white/50">{sub}</p> : null}
      </div>
    </div>
  );
}

export default function AmmDemoPage() {
  const [pool, setPool] = useState<Pool>(INITIAL_POOL);
  const [maxSide, setMaxSide] = useState(() => project(INITIAL_POOL, 0).maxSideUsd);

  const [supplyStr, setSupplyStr] = useState(() => inputFmt(INITIAL_POOL.supply));
  const [xStr, setXStr] = useState(() => inputFmt(INITIAL_POOL.x0));
  const [yStr, setYStr] = useState(() => inputFmt(INITIAL_POOL.y0));
  const [mcStr, setMcStr] = useState(() => inputFmt(INITIAL_POOL.mcap));
  const [solStr, setSolStr] = useState(() => inputFmt(INITIAL_POOL.solUsd));
  const [spendStr, setSpendStr] = useState(() => inputFmt(500));

  const [supplySlider, setSupplySlider] = useState(clampLog(INITIAL_POOL.supply, SLIDERS.supply.min, SLIDERS.supply.max));
  const [xSlider, setXSlider] = useState(clampLog(INITIAL_POOL.x0, SLIDERS.x.min, SLIDERS.x.max));
  const [ySlider, setYSlider] = useState(clampLog(INITIAL_POOL.y0, SLIDERS.y.min, SLIDERS.y.max));
  const [mcSlider, setMcSlider] = useState(clampLog(INITIAL_POOL.mcap, SLIDERS.mc.min, SLIDERS.mc.max));
  const [supplyCeil, setSupplyCeil] = useState<number>(SLIDERS.supply.max);
  const [xCeil, setXCeil] = useState<number>(SLIDERS.x.max);
  const [yCeil, setYCeil] = useState<number>(SLIDERS.y.max);

  const [buyErr, setBuyErr] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [pasteNote, setPasteNote] = useState("");
  const [loadingPool, setLoadingPool] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [loaded, setLoaded] = useState<LoadedPool | null>(null);
  const loadReq = useRef(0);

  const view = project(pool, maxSide);
  const curve = view.ok ? curveModel(pool) : null;
  const qu = quoteUsdOf(pool.quote, pool.solUsd);
  const unit = pool.quote === "USD" ? "USD" : pool.quoteSymbol;

  useEffect(() => {
    const mint = new URLSearchParams(window.location.search).get("mint")?.trim();
    if (mint) {
      setAddress(mint);
      void loadPool(mint);
    }
    return () => {
      loadReq.current += 1;
    };
    // Preload once from the link. Later loads go through the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenId(null);
    };
    const onClick = () => setOpenId(null);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, []);

  function paintY(y0: number) {
    if (typeof document !== "undefined" && document.activeElement?.id === "amm-y") return;
    setYStr(inputFmt(y0));
    if (Number.isFinite(y0) && y0 > 0) setYSlider(clampLog(y0, SLIDERS.y.min, SLIDERS.y.max));
  }

  function put(next: Pool, resetScale: boolean) {
    setMaxSide((prev) => project(next, resetScale ? 0 : prev).maxSideUsd);
    setPool(next);
  }

  function applyFresh(next: Pool) {
    if (next.y0 !== pool.y0) paintY(next.y0);
    setBuyErr("");
    put(next, true);
  }

  function onSupply(raw: string) {
    setSupplyStr(raw);
    const supply = parseNum(raw);
    if (Number.isFinite(supply) && supply > 0) setSupplySlider(clampLog(supply, SLIDERS.supply.min, SLIDERS.supply.max));
    applyFresh(freshPool({ ...pool, supply }));
  }
  function onSupplySlide(raw: number) {
    const supply = fromSlider(raw);
    setSupplySlider(raw);
    setSupplyStr(inputFmt(supply));
    applyFresh(freshPool({ ...pool, supply }));
  }
  function onX(raw: string) {
    setXStr(raw);
    const x0 = parseNum(raw);
    if (Number.isFinite(x0) && x0 > 0) setXSlider(clampLog(x0, SLIDERS.x.min, SLIDERS.x.max));
    applyFresh(freshPool({ ...pool, x0 }));
  }
  function onXSlide(raw: number) {
    const x0 = fromSlider(raw);
    setXSlider(raw);
    setXStr(inputFmt(x0));
    applyFresh(freshPool({ ...pool, x0 }));
  }
  function onY(raw: string) {
    setYStr(raw);
    const y0 = parseNum(raw);
    if (Number.isFinite(y0) && y0 > 0) setYSlider(clampLog(y0, SLIDERS.y.min, SLIDERS.y.max));
    setBuyErr("");
    put(freshPool({ ...pool, y0 }), true);
  }
  function onYSlide(raw: number) {
    const y0 = fromSlider(raw);
    setYSlider(raw);
    setYStr(inputFmt(y0));
    setBuyErr("");
    put(freshPool({ ...pool, y0 }), true);
  }
  function onMc(raw: string) {
    setMcStr(raw);
    const mcap = parseNum(raw);
    if (Number.isFinite(mcap) && mcap > 0) setMcSlider(clampLog(mcap, SLIDERS.mc.min, SLIDERS.mc.max));
    applyFresh(freshPool({ ...pool, mcap }));
  }
  function onMcSlide(raw: number) {
    const mcap = fromSlider(raw);
    setMcSlider(raw);
    setMcStr(inputFmt(mcap));
    applyFresh(freshPool({ ...pool, mcap }));
  }
  function onSol(raw: string) {
    setSolStr(raw);
    const solUsd = parseNum(raw);
    const prev = pool;
    if (prev.mode === "mcap") {
      applyFresh(freshPool({ ...prev, solUsd }));
    } else {
      put({ ...prev, solUsd }, false);
    }
  }
  function onMode(m: Mode) {
    const prev = pool;
    if (m === prev.mode) return;
    const next = withMode(prev, m);
    if (m === "mcap") {
      setMcStr(inputFmt(next.mcap));
      if (Number.isFinite(next.mcap) && next.mcap > 0) setMcSlider(clampLog(next.mcap, SLIDERS.mc.min, SLIDERS.mc.max));
    }
    applyFresh(next);
  }
  function onQuote(q: Quote) {
    const prev = pool;
    if (q === prev.quote) return;
    applyFresh(withQuote(prev, q));
  }

  function paintLoaded(data: LoadedPool) {
    const supplyTop = ceilLog(data.supply, SLIDERS.supply.max);
    const xTop = ceilLog(data.tokensInPool, SLIDERS.x.max);
    const yTop = ceilLog(data.quoteInPool, SLIDERS.y.max);
    setSupplyCeil(supplyTop);
    setXCeil(xTop);
    setYCeil(yTop);
    setSupplyStr(inputFmt(data.supply));
    setXStr(inputFmt(data.tokensInPool));
    setYStr(inputFmt(data.quoteInPool));
    setSolStr(inputFmt(data.quoteUsd));
    setSupplySlider(clampLog(data.supply, SLIDERS.supply.min, supplyTop));
    setXSlider(clampLog(data.tokensInPool, SLIDERS.x.min, xTop));
    setYSlider(clampLog(data.quoteInPool, SLIDERS.y.min, yTop));
    setLoaded(data);
    setBuyErr("");
    put(
      freshPool({
        ...pool,
        supply: data.supply,
        x0: data.tokensInPool,
        y0: data.quoteInPool,
        quote: "SOL",
        quoteSymbol: data.quoteSymbol,
        solUsd: data.quoteUsd,
        mode: "pool",
      }),
      true,
    );
  }

  async function loadPool(raw: string) {
    const q = raw.trim();
    if (!q) {
      setLoadErr("Paste a token mint or a pool address.");
      return;
    }
    const id = ++loadReq.current;
    setLoadingPool(true);
    setLoadErr("");
    try {
      const res = await fetch(`/api/amm-demo/pool?mint=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { ok?: boolean; error?: string } & Partial<LoadedPool>;
      if (id !== loadReq.current) return;
      if (!res.ok || !data.ok || !data.mint || !data.quoteSymbol) {
        setLoadErr(data.error || "No liquidity pool found for that address.");
        return;
      }
      paintLoaded(data as LoadedPool);
      const url = new URL(window.location.href);
      if (url.searchParams.get("mint") !== q) {
        url.searchParams.set("mint", q);
        window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}`);
      }
    } catch {
      if (id === loadReq.current) setLoadErr("Couldn't reach the pool data. Try again in a moment.");
    } finally {
      if (id === loadReq.current) setLoadingPool(false);
    }
  }

  async function pasteAddress() {
    setPasteNote("");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setPasteNote("Nothing to paste. Copy an address first.");
        return;
      }
      setAddress(text);
      setLoadErr("");
    } catch {
      setPasteNote("Couldn't read the clipboard. Tap the field and paste instead.");
      document.getElementById("amm-mint")?.focus();
    }
  }

  function clearAddress() {
    setAddress("");
    setPasteNote("");
    setLoadErr("");
    document.getElementById("amm-mint")?.focus();
  }

  function reformat(raw: string, set: (s: string) => void) {
    const v = parseNum(raw);
    if (Number.isFinite(v)) set(inputFmt(v));
  }

  function doBuy(dollars: number) {
    const prev = pool;
    const check = project(prev, 0);
    if (!check.ok) {
      setBuyErr("Fix the pool settings in step 1 first.");
      return;
    }
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setBuyErr("Type how many dollars you want to spend, more than zero.");
      return;
    }
    const quotePx = quoteUsdOf(prev.quote, prev.solUsd);
    const qIn = dollars / quotePx;
    const r = buy(prev.x, prev.y, qIn, prev.fee ? 0.003 : 0);
    if (!Number.isFinite(r.out) || r.out <= 0) {
      setBuyErr("That trade didn't work. Try a different amount.");
      return;
    }
    const slip = (qIn / r.out / r.oldPrice - 1) * 100;
    const move = (r.newPrice / r.oldPrice - 1) * 100;
    const t = {
      n: prev.trades.length + 1,
      dollars,
      qIn,
      out: r.out,
      fee: r.fee,
      feeOn: prev.fee,
      before: r.oldPrice,
      after: r.newPrice,
      slip,
      move,
      x: r.newX,
      y: r.newY,
      qu: quotePx,
    };
    setBuyErr("");
    put(
      {
        ...prev,
        trail: [...prev.trail, { x: prev.x, y: prev.y }],
        x: r.newX,
        y: r.newY,
        trades: [...prev.trades, t],
        last: t,
      },
      false,
    );
  }

  const bad = (f: Field) => view.bad.includes(f);
  const help =
    pool.mode === "mcap"
      ? "Pick the market cap you want, and the jar works out how much money to put next to your tokens. Changing these starts a fresh pool and clears your trades."
      : "Drag a slider or type a number. Changing these starts a fresh pool and clears your trades.";

  return (
    <Tips.Provider value={{ openId, toggle: (id) => setOpenId((cur) => (cur === id ? null : id)) }}>
      <style>{`
        .amm-range{-webkit-appearance:none;appearance:none;height:44px;background:transparent;margin:0;cursor:pointer;touch-action:pan-y}
        .amm-range::-webkit-slider-runnable-track{height:8px;background:color-mix(in srgb, currentColor 14%, transparent);border-radius:999px}
        .amm-range::-moz-range-track{height:8px;background:color-mix(in srgb, currentColor 14%, transparent);border-radius:999px;border:0}
        .amm-range::-webkit-slider-thumb{-webkit-appearance:none;width:30px;height:30px;margin-top:-11px;border-radius:999px;background:#a855f7;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.25)}
        .amm-range::-moz-range-thumb{width:24px;height:24px;border-radius:999px;background:#a855f7;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.25)}
        html.dark .amm-range::-webkit-slider-thumb,html.dark .amm-range::-moz-range-thumb{border-color:#18181b}
        .amm-range:focus-visible{outline:3px solid #a855f7;outline-offset:2px;border-radius:999px}
        .amm-fill{transition:height .6s cubic-bezier(.2,.8,.2,1)}
        .amm-dot{transition:cx .6s cubic-bezier(.2,.8,.2,1),cy .6s cubic-bezier(.2,.8,.2,1)}
        .amm-guide{transition:x1 .6s cubic-bezier(.2,.8,.2,1),y1 .6s cubic-bezier(.2,.8,.2,1),x2 .6s cubic-bezier(.2,.8,.2,1),y2 .6s cubic-bezier(.2,.8,.2,1)}
        @media (prefers-reduced-motion:reduce){.amm-fill,.amm-dot,.amm-guide{transition:none!important}}
      `}</style>
      <div className="min-h-screen bg-zinc-50 text-gray-900 dark:bg-black dark:text-white">
        <Navbar />
        <main className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-28 pt-5 sm:px-6 sm:pb-20 sm:pt-8">
          <PageTransition>
            <header className="relative overflow-hidden rounded-3xl border border-purple-500/20 bg-gradient-to-br from-purple-500/[0.12] via-purple-500/[0.04] to-transparent p-5 sm:p-8">
              <div
                aria-hidden
                className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-purple-500/20 blur-3xl"
              />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/25 bg-white/70 px-3 py-1 text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-purple-700 dark:bg-black/30 dark:text-purple-300">
                <FlaskConical size={13} strokeWidth={2.25} aria-hidden />
                Pool jar · a tiny playground
              </span>
              <h1 className="mt-4 text-[clamp(2.4rem,8vw,3.8rem)] font-bold leading-none tracking-tight">
                <span className="font-normal text-purple-600 dark:text-purple-400">x</span> × y = k
              </h1>
              <p className="mt-3 max-w-[34em] text-lg font-medium leading-snug sm:text-xl">
                Nobody sets a pool&apos;s price. The pool does, by keeping tokens × money the same.
              </p>
              <p className="mt-2 max-w-[36em] text-[0.98rem] leading-snug text-gray-600 dark:text-white/65">
                A liquidity pool is a jar holding two things: tokens and money. Fill the jar, then buy some tokens and
                watch the price move.
              </p>
              <ol className="mt-5 flex flex-wrap gap-2" aria-label="Steps">
                {[
                  ["s1-card", "1 · Fill"],
                  ["s2-card", "2 · Read"],
                  ["s3-card", "3 · See"],
                  ["s4-card", "4 · Buy"],
                ].map(([id, label]) => (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                      className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-black/10 bg-white/80 px-4 text-sm font-medium text-gray-800 transition hover:bg-white dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:hover:bg-white/[0.12]"
                    >
                      {label}
                    </button>
                  </li>
                ))}
              </ol>
            </header>

            <section id="s1-card" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="s1">
              <Step n="1" kicker="Step 1" title="Fill the jar" sub={help} id="s1" />

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <span id="modeLbl" className="font-medium">
                  How do you want to start?
                </span>
                <div role="group" aria-labelledby="modeLbl" className={`${segTrack} w-full sm:w-auto`}>
                  <button type="button" aria-pressed={pool.mode === "pool"} className={pool.mode === "pool" ? segOn : segOff} onClick={() => onMode("pool")}>
                    I set the pool
                  </button>
                  <button type="button" aria-pressed={pool.mode === "mcap"} className={pool.mode === "mcap" ? segOn : segOff} onClick={() => onMode("mcap")}>
                    I pick the market cap
                  </button>
                </div>
              </div>

              <form
                className={`${inner} mt-4 p-4`}
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadPool(address);
                }}
              >
                <h3 className="flex items-center gap-2 text-base font-bold tracking-tight">
                  <Search size={16} strokeWidth={2.25} className="text-purple-600 dark:text-purple-400" aria-hidden />
                  Load a real pool
                </h3>
                <p className="mt-1 max-w-[40em] text-[0.9rem] leading-snug text-gray-500 dark:text-white/50">
                  Paste a token mint or a pool address. The jar fills from that pool&apos;s tokens and money. A buy here is a
                  simulation, no real trade.
                </p>
                <div className="mt-3 flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-stretch">
                  <div className="relative min-w-0 flex-1">
                    <input
                      id="amm-mint"
                      value={address}
                      onChange={(e) => {
                        setAddress(e.target.value);
                        if (pasteNote) setPasteNote("");
                      }}
                      placeholder="Mint or pool address"
                      type="text"
                      inputMode="text"
                      enterKeyHint="go"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      aria-label="Token mint or pool address"
                      className={`min-h-12 w-full min-w-0 rounded-2xl border border-black/10 bg-white py-2 pl-4 font-mono text-base text-gray-900 placeholder:font-sans placeholder:text-gray-400 focus:border-purple-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-500 dark:border-white/15 dark:bg-black/40 dark:text-white dark:placeholder:text-white/35 ${address ? "pr-[6.5rem]" : "pr-14"}`}
                    />
                    <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center">
                      {address ? (
                        <button
                          type="button"
                          onClick={clearAddress}
                          aria-label="Clear address"
                          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-gray-500 transition hover:bg-black/[0.06] active:scale-95 dark:text-white/60 dark:hover:bg-white/[0.1]"
                        >
                          <X size={18} aria-hidden />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void pasteAddress()}
                        aria-label="Paste address from clipboard"
                        className="inline-flex h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-full bg-black/[0.05] px-3 text-sm font-semibold text-gray-800 transition hover:bg-black/[0.09] active:scale-95 dark:bg-white/[0.08] dark:text-white/85 dark:hover:bg-white/[0.14]"
                      >
                        <ClipboardPaste size={16} aria-hidden />
                        <span className="hidden min-[400px]:inline">Paste</span>
                      </button>
                    </div>
                  </div>
                  <button type="submit" className={`${btnPrimary} w-full min-[480px]:w-auto`} disabled={loadingPool}>
                    {loadingPool ? (
                      <>
                        <Loader2 size={16} className="animate-spin" aria-hidden />
                        Loading
                      </>
                    ) : (
                      "Load"
                    )}
                  </button>
                </div>
                {loadingPool ? (
                  <div className="mt-3 space-y-2" aria-hidden>
                    <div className="h-4 w-1/3 animate-pulse rounded-full bg-black/10 dark:bg-white/10" />
                    <div className="h-3 w-2/3 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/[0.07]" />
                  </div>
                ) : null}
                {pasteNote ? (
                  <p className="mt-2.5 text-sm text-gray-600 dark:text-white/60" role="status">
                    {pasteNote}
                  </p>
                ) : null}
                {loadErr ? (
                  <p className={alertBox} role="alert">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                    <span>{loadErr}</span>
                  </p>
                ) : null}
                {loaded ? (
                  <div className="mt-3 rounded-2xl border border-purple-500/20 bg-purple-500/[0.06] p-3.5 text-[0.95rem] leading-snug">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold">
                        {loaded.symbol}
                        {loaded.name ? <span className="font-medium text-gray-600 dark:text-white/65"> · {loaded.name}</span> : null}
                      </p>
                      <a href={loaded.url} target="_blank" rel="noreferrer" className={`${btnUtility} !min-h-11`}>
                        View the pool
                        <ExternalLink size={14} aria-hidden />
                      </a>
                    </div>
                    <p className="mt-1.5 text-gray-600 dark:text-white/60">
                      {dexLabel(loaded.dex, loaded.labels)} · {fmt(loaded.tokensInPool)} {loaded.symbol} next to{" "}
                      {fmt(loaded.quoteInPool)} {loaded.quoteSymbol} ({usd(loaded.quoteInPool * loaded.quoteUsd)}).
                    </p>
                    {loaded.constantProduct ? null : (
                      <p className="mt-1.5 text-sm">
                        This pool isn&apos;t a plain x × y = k jar (concentrated liquidity), so the curve is only a sketch.
                      </p>
                    )}
                  </div>
                ) : null}
              </form>

              <div className="mt-2 divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                <div className={fieldRow}>
                  <label htmlFor="amm-supply" className="min-w-0 font-medium leading-snug">
                    All tokens that exist{" "}
                    <span className="whitespace-nowrap">
                      (
                      <Tip id="t-supply" text="Every token ever made, including ones sitting outside the pool. Market cap counts all of them.">
                        total supply
                      </Tip>
                      )
                    </span>
                  </label>
                  <AmountField
                    id="amm-supply"
                    value={supplyStr}
                    suffix="tokens"
                    bad={bad("supply")}
                    onValue={onSupply}
                    onDone={() => reformat(supplyStr, setSupplyStr)}
                  />
                  <input
                    className="amm-range w-full text-current sm:basis-full"
                    type="range"
                    min={SLIDERS.supply.min}
                    max={supplyCeil}
                    step={0.01}
                    value={supplySlider}
                    aria-label="All tokens that exist, slider"
                    onChange={(e) => onSupplySlide(Number(e.target.value))}
                  />
                </div>

                <div className={fieldRow}>
                  <label htmlFor="amm-x" className="min-w-0 font-medium leading-snug">
                    Tokens put in the pool (
                    <Tip id="t-x" text="x is how many tokens are sitting in the pool right now, waiting to be bought.">
                      x
                    </Tip>
                    )
                  </label>
                  <AmountField
                    id="amm-x"
                    value={xStr}
                    suffix="tokens"
                    bad={bad("x")}
                    onValue={onX}
                    onDone={() => reformat(xStr, setXStr)}
                  />
                  <input
                    className="amm-range w-full text-current sm:basis-full"
                    type="range"
                    min={SLIDERS.x.min}
                    max={xCeil}
                    step={0.01}
                    value={xSlider}
                    aria-label="Tokens put in the pool, slider"
                    onChange={(e) => onXSlide(Number(e.target.value))}
                  />
                  {view.xHint ? <p className="text-sm text-gray-500 dark:text-white/45 sm:basis-full">{view.xHint}</p> : null}
                </div>

                {pool.mode === "mcap" && (
                  <div className={fieldRow}>
                    <label htmlFor="amm-mc" className="min-w-0 font-medium leading-snug">
                      Market cap you want to start at{" "}
                      <span className="whitespace-nowrap">
                        (
                        <Tip
                          id="t-mc2"
                          text="Market cap is the price of one token times every token that exists, like pricing a whole jar of marbles from the price of one."
                        >
                          market cap
                        </Tip>
                        )
                      </span>
                      , in dollars
                    </label>
                  <AmountField
                    id="amm-mc"
                    value={mcStr}
                    suffix="USD"
                    bad={bad("mc")}
                    onValue={onMc}
                    onDone={() => reformat(mcStr, setMcStr)}
                  />
                    <input
                      className="amm-range w-full text-current sm:basis-full"
                      type="range"
                      min={SLIDERS.mc.min}
                      max={SLIDERS.mc.max}
                      step={0.01}
                      value={mcSlider}
                      aria-label="Market cap you want, slider"
                      onChange={(e) => onMcSlide(Number(e.target.value))}
                    />
                    {view.mcHint ? <p className="text-sm text-gray-500 dark:text-white/45 sm:basis-full">{view.mcHint}</p> : null}
                  </div>
                )}

                {pool.mode === "pool" && (
                  <div className={fieldRow}>
                    <label htmlFor="amm-y" className="min-w-0 font-medium leading-snug">
                      {unit} put in the pool (
                      <Tip id="t-y" text="y is how much money (SOL or dollars) is sitting in the pool, ready to pay people who sell tokens back.">
                        y
                      </Tip>
                      )
                    </label>
                  <AmountField
                    id="amm-y"
                    value={yStr}
                    suffix="{unit}"
                    bad={bad("y")}
                    onValue={onY}
                    onDone={() => reformat(yStr, setYStr)}
                  />
                    <input
                      className="amm-range w-full text-current sm:basis-full"
                      type="range"
                      min={SLIDERS.y.min}
                      max={yCeil}
                      step={0.01}
                      value={ySlider}
                      aria-label="Money put in the pool, slider"
                      onChange={(e) => onYSlide(Number(e.target.value))}
                    />
                  </div>
                )}

                <div className="flex flex-col gap-2.5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <span id="quoteLbl" className="font-medium">
                    Money in the pool is counted in
                  </span>
                  <div role="group" aria-labelledby="quoteLbl" className={`${segTrack} w-full sm:w-56`}>
                    <button type="button" aria-pressed={pool.quote === "SOL"} className={pool.quote === "SOL" ? segOn : segOff} onClick={() => onQuote("SOL")}>
                      {pool.quoteSymbol}
                    </button>
                    <button type="button" aria-pressed={pool.quote === "USD"} className={pool.quote === "USD" ? segOn : segOff} onClick={() => onQuote("USD")}>
                      USD
                    </button>
                  </div>
                </div>

                {pool.quote === "SOL" && (
                  <div className={fieldRow}>
                    <label htmlFor="amm-sol" className={fieldLabel}>
                      Price of 1 {pool.quoteSymbol} in dollars
                    </label>
<AmountField
                      id="amm-sol"
                      value={solStr}
                      prefix="$"
                      suffix="USD"
                      bad={bad("sol")}
                      onValue={onSol}
                      onDone={() => reformat(solStr, setSolStr)}
                    />
                  </div>
                )}
              </div>

              {view.errors.length > 0 && (
                <p className={alertBox} role="alert">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                  <span>{view.errors.join(" ")}</span>
                </p>
              )}

              {view.solved && <SolvedBlock solved={view.solved} symbol={pool.quoteSymbol} />}
            </section>

            <section id="s2-card" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="s2">
              <Step n="2" kicker="Step 2" title="Read the pool" id="s2" />
              <dl className="grid grid-cols-2 gap-2.5 sm:gap-3">
                <div className="col-span-2 rounded-2xl bg-purple-500/[0.08] p-4 sm:col-span-1 dark:bg-purple-400/[0.12]">
                  <dt className="text-sm font-medium text-gray-600 dark:text-white/65">
                    <Tip id="t-price" text="The price of one token is simply the money in the pool divided by the tokens in the pool (y ÷ x).">
                      Price
                    </Tip>
                  </dt>
                  <dd className="m-0 mt-1 break-words text-2xl font-bold tabular-nums tracking-tight sm:text-3xl">{view.priceUsd}</dd>
                  {view.priceQuote ? <dd className="m-0 mt-0.5 text-sm tabular-nums text-gray-600 dark:text-white/60">{view.priceQuote}</dd> : null}
                  <dd className="m-0 mt-1 text-xs text-gray-500 dark:text-white/45">money ÷ tokens, y ÷ x</dd>
                </div>
                <div className={`${inner} col-span-2 p-4 sm:col-span-1`}>
                  <dt className="text-sm font-medium text-gray-600 dark:text-white/65">
                    <Tip id="t-mc" text="Market cap is the price of one token times every token that exists, like pricing a whole jar of marbles from the price of one.">
                      Market cap
                    </Tip>
                  </dt>
                  <dd className="m-0 mt-1 break-words text-2xl font-bold tabular-nums tracking-tight sm:text-3xl">{view.mcap}</dd>
                  {view.mcapQ ? <dd className="m-0 mt-0.5 text-sm tabular-nums text-gray-600 dark:text-white/60">{view.mcapQ}</dd> : null}
                  <dd className="m-0 mt-1 text-xs text-gray-500 dark:text-white/45">price × all tokens</dd>
                </div>
                <div className={`${inner} p-4`}>
                  <dt className="text-sm font-medium text-gray-600 dark:text-white/65">
                    <Tip id="t-k" text="k is tokens times money (x × y), a magic number the pool keeps the same whenever someone trades.">
                      k
                    </Tip>
                  </dt>
                  <dd className="m-0 mt-1 break-words text-lg font-bold tabular-nums sm:text-xl">{view.k}</dd>
                  <dd className="m-0 mt-1 text-xs text-gray-500 dark:text-white/45">tokens × money</dd>
                </div>
                <div className={`${inner} p-4`}>
                  <dt className="text-sm font-medium text-gray-600 dark:text-white/65">Pool balances</dt>
                  <dd className="m-0 mt-1 text-xs text-gray-500 dark:text-white/45">what&apos;s in the jar right now</dd>
                  <dd className="m-0 mt-1.5 break-words text-lg font-bold tabular-nums sm:text-xl">{view.balX}</dd>
                  {view.balY ? <dd className="m-0 mt-0.5 whitespace-pre-line text-sm tabular-nums text-gray-600 dark:text-white/60">{view.balY}</dd> : null}
                </div>
              </dl>
            </section>

            <section id="s3-card" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="s3">
              <Step n="3" kicker="Step 3" title="See the pool" id="s3" />
              <div className="grid items-stretch gap-4 sm:grid-cols-2">
                <div className={`${inner} flex min-w-0 flex-col p-4`}>
                  <div className="grid h-[240px] grid-cols-2 gap-4 sm:h-[260px]">
                    <Jar
                      hatch
                      height={view.barX}
                      value={view.barXv}
                      caption={
                        <>
                          tokens · worth {view.barXusd}
                        </>
                      }
                    />
                    <Jar
                      height={view.barY}
                      value={view.barYv}
                      caption={
                        <>
                          {view.quoteName} · worth {view.barYusd}
                        </>
                      }
                    />
                  </div>
                  <p className="mt-3 text-sm leading-snug text-gray-500 dark:text-white/50">
                    Bar heights show each side in dollars, so you can compare them. At today&apos;s price, both sides of a pool are always worth the same.
                  </p>
                </div>
                <div className={`${inner} flex min-w-0 flex-col p-3 sm:p-4`}>
                  <Curve ok={view.ok} curve={curve} quote={unit} />
                  <p className="mt-2 px-1 text-sm leading-snug text-gray-500 dark:text-white/50">
                    Every spot on this curve has the same k. Buying slides the dot left and up: fewer tokens, more money, higher price.
                  </p>
                </div>
              </div>
            </section>

            <section id="s4-card" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="s4">
              <Step n="4" kicker="Step 4" title="Buy some tokens" id="s4" />
              {loaded ? (
                <p className="mb-3 inline-flex rounded-full bg-purple-500/10 px-3 py-1 text-sm font-medium text-purple-700 dark:text-purple-300">
                  Simulation, no real trade.
                </p>
              ) : null}
              <div className={`${inner} p-4`}>
                <label htmlFor="amm-spend" className="block text-sm font-medium text-gray-600 dark:text-white/65">
                  Dollars to spend
                </label>
                <div className="relative mt-1.5">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[1.6rem] font-bold text-gray-400 dark:text-white/40">$</span>
                  <input
                    id="amm-spend"
                    className="h-14 w-full min-w-0 rounded-2xl border border-black/10 bg-white pl-9 pr-16 font-[inherit] text-[1.75rem] font-bold tabular-nums tracking-tight text-gray-900 transition focus:border-purple-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-500 dark:border-white/15 dark:bg-black/40 dark:text-white"
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9.,]*"
                    enterKeyHint="go"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={spendStr}
                    onChange={(e) => setSpendStr(e.target.value)}
                    onBlur={() => reformat(spendStr, setSpendStr)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") doBuy(parseNum(spendStr));
                    }}
                  />
                  <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-500 dark:text-white/50" aria-hidden>
                    USD
                  </span>
                </div>
                <button
                  type="button"
                  className={`${btnPrimary} mt-3 w-full !min-h-[52px] text-base`}
                  onClick={() => doBuy(parseNum(spendStr))}
                >
                  Buy tokens
                </button>
                <div className="mt-3 grid grid-cols-4 gap-2" aria-label="Quick amounts">
                  {[
                    [10, "$10"],
                    [100, "$100"],
                    [1000, "$1,000"],
                    [5000, "$5,000"],
                  ].map(([amt, label]) => (
                    <button
                      key={label}
                      type="button"
                      className={`${btnSecondary} !min-h-11 !px-2 text-[0.95rem]`}
                      onClick={() => {
                        const n = Number(amt);
                        setSpendStr(inputFmt(n));
                        doBuy(n);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.95rem]">
                <input
                  type="checkbox"
                  className="h-6 w-6 shrink-0 accent-purple-500"
                  checked={pool.fee}
                  onChange={(e) => put({ ...pool, fee: e.target.checked }, false)}
                />
                Take a 0.3% trading fee (kept in the pool, like many real pools)
              </label>
              {buyErr ? (
                <p className={alertBox} role="alert">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                  <span>{buyErr}</span>
                </p>
              ) : null}
              {pool.last && <Result t={pool.last} quote={unit} />}
            </section>

            <section className={`${card} mt-5`} aria-labelledby="s5">
              <div className="flex items-start justify-between gap-3">
                <Step n={<ListOrdered size={16} aria-hidden />} kicker="Log" title="Your trades" id="s5" />
                <button type="button" className={`${btnSecondary} shrink-0 !min-h-11 px-4 text-sm`} onClick={() => applyFresh(freshPool(pool))}>
                  <RotateCcw size={15} aria-hidden />
                  Reset pool
                </button>
              </div>
              {pool.trades.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-black/15 px-4 py-8 text-center dark:border-white/15">
                  <p className="font-medium">No trades yet</p>
                  <p className="mt-1 text-sm text-gray-500 dark:text-white/50">Buy something above and each trade shows up here.</p>
                </div>
              ) : (
                <History trades={pool.trades} qu={qu} />
              )}
              {pool.trades.length > 0 ? (
                <p className="mt-3 text-sm text-gray-500 dark:text-white/45">
                  {`${pool.trades.length} ${pool.trades.length === 1 ? "trade" : "trades"} since the pool was set.`}
                </p>
              ) : null}
            </section>

            <footer className="mt-8 px-1">
              <p className="text-center text-sm text-gray-500 dark:text-white/45 sm:text-left">
                Made for learning. No fees unless you switch them on, no real money, and prices are pretend.
              </p>
              <div className="mt-4 flex flex-col gap-2 min-[420px]:flex-row min-[420px]:flex-wrap">
                <Link href="/create" className={`${btnPrimary} text-sm`}>
                  Make your token
                </Link>
                <Link href="/pool" className={`${btnSecondary} px-6 text-sm`} style={{ minHeight: 48 }}>
                  Add liquidity
                </Link>
              </div>
            </footer>
          </PageTransition>
        </main>
      </div>
    </Tips.Provider>
  );
}

function SolvedBlock({ solved, symbol }: { solved: Solved; symbol: string }) {
  if (!solved.ok) {
    return (
      <p className="mt-4 rounded-2xl border-l-4 border-purple-500 bg-purple-500/[0.06] px-4 py-3 text-lg leading-snug" aria-live="polite">
        Fix the settings above to see how much money the pool needs.
      </p>
    );
  }
  return (
    <p className="mt-4 rounded-2xl border-l-4 border-purple-500 bg-purple-500/[0.06] px-4 py-3 text-lg leading-snug" aria-live="polite">
      To start at a <b>{solved.mcap} market cap</b>, put{" "}
      <b className="text-purple-600 dark:text-purple-400">{solved.money}</b> next to your <b>{solved.tokens} tokens</b>.
      <span className="mt-1 block text-sm font-normal text-gray-600 dark:text-white/55">
        That makes one token cost {solved.price}
        {solved.sol ? ` (${solved.sol} ${symbol}). ` : ". "}
        <Tip
          id="t-rev"
          text="The price is the market cap shared out among every token, and the pool's money must match its tokens at that price, so money needed = price × tokens in the pool."
        >
          Why this much?
        </Tip>
      </span>
    </p>
  );
}

function Jar({
  hatch,
  height,
  value,
  caption,
}: {
  hatch?: boolean;
  height: number;
  value: string;
  caption: ReactNode;
}) {
  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-t-xl rounded-b-md border-x-2 border-b-2 border-current/70 bg-white/60 dark:bg-black/30">
        <div
          className={`amm-fill absolute inset-x-0 bottom-0 ${hatch ? "text-purple-600 dark:text-purple-300" : "bg-purple-500"}`}
          style={{
            height: `${Math.max(0, Math.min(100, height))}%`,
            backgroundImage: hatch ? "repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 9px)" : undefined,
          }}
        />
      </div>
      <div className="mt-2 text-sm leading-snug">
        <b className="block tabular-nums">{value}</b>
        <span className="text-gray-500 dark:text-white/45">{caption}</span>
      </div>
    </div>
  );
}

function Curve({ ok, curve, quote }: { ok: boolean; curve: ReturnType<typeof curveModel>; quote: string }) {
  const { W, H, L, R, T, B } = CURVE;
  const axis = "stroke-black/30 dark:stroke-white/30";
  return (
    <svg
      className="block h-auto w-full text-gray-900 dark:text-white"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Curve of x times y equals k, with a dot for the pool's current position"
      style={{ fontFamily: "inherit" }}
    >
      {ok && curve ? (
        <>
          <line className={axis} strokeWidth={1.5} x1={L} y1={T} x2={L} y2={H - B} />
          <line className={axis} strokeWidth={1.5} x1={L} y1={H - B} x2={W - R} y2={H - B} />
          <path className="fill-none stroke-purple-600 dark:stroke-purple-400" strokeWidth={2.5} strokeLinecap="round" d={curve.d} />
          <text x={(L + W - R) / 2} y={H - 10} textAnchor="middle" fontSize={12} fill="currentColor" opacity={0.6}>
            tokens in pool (x) →
          </text>
          <text
            transform={`translate(14 ${(T + H - B) / 2}) rotate(-90)`}
            textAnchor="middle"
            fontSize={12}
            fill="currentColor"
            opacity={0.6}
          >
            {quote} in pool (y) →
          </text>
          {curve.trails.map((pt, i) => (
            <circle key={i} className="fill-gray-400 dark:fill-white/40" cx={pt.cx} cy={pt.cy} r={3} />
          ))}
          <line className="amm-guide stroke-purple-500" strokeDasharray="3 4" strokeWidth={1.5} x1={L} y1={curve.cy} x2={curve.cx} y2={curve.cy} />
          <line className="amm-guide stroke-purple-500" strokeDasharray="3 4" strokeWidth={1.5} x1={curve.cx} y1={H - B} x2={curve.cx} y2={curve.cy} />
          <circle className="amm-dot fill-purple-500 stroke-white dark:stroke-black" strokeWidth={2.5} cx={curve.cx} cy={curve.cy} r={7} />
          <text x={curve.nowX} y={curve.nowY} fontSize={12} fontWeight={700} fill="currentColor">
            now
          </text>
        </>
      ) : (
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="currentColor" opacity={0.6}>
          Fix the pool settings to see the curve.
        </text>
      )}
    </svg>
  );
}

function Result({ t, quote }: { t: NonNullable<Pool["last"]>; quote: string }) {
  const row = "border-b border-black/[0.06] py-2 pr-3 last:border-0 dark:border-white/[0.08]";
  const val = "m-0 border-b border-black/[0.06] py-2 text-right font-medium tabular-nums last:border-0 dark:border-white/[0.08]";
  return (
    <div className="mt-4 rounded-2xl border border-purple-500/20 bg-purple-500/[0.05] p-4" aria-live="polite">
      <p className="mb-2 text-[1.1rem] leading-snug">
        You spent <b>{usd(t.dollars)}</b> and got <b>{fmt(t.out)} tokens</b>. The price went up{" "}
        <b className="text-purple-600 dark:text-purple-400">{pct(t.move)}</b>.
      </p>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] text-[0.95rem]">
        <dt className={row}>Price before</dt>
        <dd className={val}>{usd(t.before * t.qu)}</dd>
        <dt className={row}>Average price you paid</dt>
        <dd className={val}>{usd((t.qIn / t.out) * t.qu)}</dd>
        <dt className={row}>
          <Tip id="t-slip" text="Slippage is how much more you paid per token than the price showing before you bought, because your own buy pushed the price up.">
            Slippage
          </Tip>
          <span className="mt-0.5 block text-sm font-normal text-gray-500 dark:text-white/45">how much extra you paid per token</span>
        </dt>
        <dd className={val}>{pct(t.slip)}</dd>
        <dt className={row}>Price after</dt>
        <dd className={val}>
          {usd(t.after * t.qu)} <span className="font-normal">({fmt(t.after)} {quote})</span>
        </dd>
        <dt className={row}>Price move (before → after)</dt>
        <dd className={`${val} text-purple-600 dark:text-purple-400`}>{pct(t.move)}</dd>
        {t.feeOn && (
          <>
            <dt className={row}>Fee taken (0.3%)</dt>
            <dd className={val}>
              {fmt(t.fee)} {quote}
            </dd>
          </>
        )}
        <dt className={row}>Pool now</dt>
        <dd className={val}>
          {fmt(t.x)} tokens · {fmt(t.y)} {quote}
        </dd>
      </dl>
    </div>
  );
}

function History({ trades, qu }: { trades: Pool["trades"]; qu: number }) {
  return (
    <>
      <ul className="divide-y divide-black/[0.06] sm:hidden dark:divide-white/[0.08]">
        {trades.map((t) => (
          <li key={t.n} className="py-3 text-sm leading-relaxed">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">#{t.n} · spent {usd(t.dollars)}</span>
              <span className="rounded-full bg-purple-500/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-purple-700 dark:text-purple-300">
                {pct(t.move)}
              </span>
            </div>
            <div className="mt-0.5">
              got <b>{fmt(t.out)}</b> tokens
            </div>
            <div className="text-gray-500 dark:text-white/50">
              price after {usd(t.after * qu)} · slippage {pct(t.slip)}
            </div>
          </li>
        ))}
      </ul>
      <table className="hidden w-full border-collapse text-sm tabular-nums sm:table">
        <thead>
          <tr>
            {["#", "Spent", "Tokens got", "Price after", "Slippage", "Price move"].map((h, i) => (
              <th
                key={h}
                className={`border-b border-black/10 py-2 text-xs font-medium uppercase tracking-wide text-gray-500 dark:border-white/10 dark:text-white/45 ${i === 0 ? "text-left" : "text-right"}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr key={t.n}>
              <td className="border-b border-black/[0.06] py-2.5 text-left dark:border-white/[0.08]">{t.n}</td>
              <td className="border-b border-black/[0.06] py-2.5 text-right dark:border-white/[0.08]">{usd(t.dollars)}</td>
              <td className="border-b border-black/[0.06] py-2.5 text-right dark:border-white/[0.08]">{fmt(t.out)}</td>
              <td className="border-b border-black/[0.06] py-2.5 text-right dark:border-white/[0.08]">{usd(t.after * qu)}</td>
              <td className="border-b border-black/[0.06] py-2.5 text-right dark:border-white/[0.08]">{pct(t.slip)}</td>
              <td className="border-b border-black/[0.06] py-2.5 text-right text-purple-600 dark:border-white/[0.08] dark:text-purple-400">{pct(t.move)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
