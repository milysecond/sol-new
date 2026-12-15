"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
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
  whatHappened,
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

const seg =
  "inline-flex items-center justify-center rounded-full touch-manipulation select-none whitespace-normal text-center leading-tight transition active:scale-[0.98] cursor-pointer min-h-12 px-3.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500";
const segOn = `${seg} bg-black text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200`;
const segOff = `${seg} text-gray-900 dark:text-white bg-black/[0.04] hover:bg-black/[0.08] border border-black/15 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:border-white/15`;

const numInput =
  "w-[10.5em] max-w-[46%] shrink-0 border-0 border-b-2 border-black bg-transparent px-0.5 py-1 text-right font-[inherit] tabular-nums text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 dark:border-white dark:text-white";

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
        className="inline-flex min-h-11 items-center cursor-help border-b-2 border-dotted border-purple-500 bg-transparent px-0.5 font-[inherit] text-inherit focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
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
        className="pointer-events-none rounded-md bg-black px-2.5 py-2 text-left text-[13px] font-normal leading-snug text-white dark:bg-white dark:text-black"
      >
        {text}
      </span>
    </span>
  );
}

function Step({ kicker, title, id }: { kicker: string; title: string; id: string }) {
  return (
    <div className="mb-4 flex items-baseline gap-3">
      <b className="text-xs font-medium tracking-[0.12em] text-gray-500 dark:text-white/45">{kicker}</b>
      <h2 id={id} className="text-2xl font-bold tracking-tight">
        {title}
      </h2>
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
  const [spendStr, setSpendStr] = useState(() => inputFmt(10));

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
  const [loadingPool, setLoadingPool] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [loaded, setLoaded] = useState<LoadedPool | null>(null);
  const [advanced, setAdvanced] = useState(false);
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

  function reformat(raw: string, set: (s: string) => void) {
    const v = parseNum(raw);
    if (Number.isFinite(v)) set(inputFmt(v));
  }

  function doBuy(dollars: number) {
    const prev = pool;
    const check = project(prev, 0);
    if (!check.ok) {
      setBuyErr("Set both jars above zero first. Open Advanced if you need to change the numbers.");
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
        .amm-range{-webkit-appearance:none;appearance:none;height:44px;background:transparent;margin:0;cursor:pointer}
        .amm-range::-webkit-slider-runnable-track{height:3px;background:currentColor;border-radius:999px}
        .amm-range::-moz-range-track{height:3px;background:currentColor;border-radius:999px;border:0}
        .amm-range::-webkit-slider-thumb{-webkit-appearance:none;width:44px;height:44px;margin-top:-20.5px;border-radius:999px;background:#fff;border:3px solid currentColor}
        .amm-range::-moz-range-thumb{width:44px;height:44px;border-radius:999px;background:#fff;border:3px solid currentColor}
        html.dark .amm-range::-webkit-slider-thumb,html.dark .amm-range::-moz-range-thumb{background:#000}
        .amm-range:focus-visible{outline:3px solid #a855f7;outline-offset:2px}
        .amm-fill{transition:height .6s cubic-bezier(.2,.8,.2,1)}
        .amm-dot{transition:cx .6s cubic-bezier(.2,.8,.2,1),cy .6s cubic-bezier(.2,.8,.2,1)}
        .amm-guide{transition:x1 .6s cubic-bezier(.2,.8,.2,1),y1 .6s cubic-bezier(.2,.8,.2,1),x2 .6s cubic-bezier(.2,.8,.2,1),y2 .6s cubic-bezier(.2,.8,.2,1)}
        @media (prefers-reduced-motion:reduce){.amm-fill,.amm-dot,.amm-guide{transition:none!important}}
      `}</style>
      <div className="min-h-screen bg-white text-gray-900 dark:bg-black dark:text-white">
        <Navbar />
        <main className="mx-auto w-full min-w-0 max-w-2xl px-4 pb-16 pt-6 text-base sm:px-6 sm:pt-10">
          <PageTransition>
            <header>
              <p className="mb-2.5 text-[0.78rem] font-medium uppercase tracking-[0.14em] text-gray-500 dark:text-white/45">
                Pool jar · a tiny playground
              </p>
              <h1 className="text-[clamp(2.6rem,9vw,4.4rem)] font-bold leading-[0.95] tracking-tight">
                <span className="font-normal">x</span> × y = k
              </h1>
              <p className="mt-4 max-w-[34em] text-lg leading-snug text-gray-800 dark:text-white/80">
                A pool is two jars: one of tokens, one of money. The price is just the ratio, how much money sits next to
                each token.
              </p>
            </header>

            <ol className="mt-8 space-y-3" aria-label="Try it">
              {(
                [
                  ["1", "Look at the pool", "The two jars start worth the same. That ratio is the price.", "look"],
                  ["2", "Buy some", "A few dollars are already filled in. Press Buy. Nothing real is spent.", "buy"],
                  ["3", "See the price move", "Taking tokens out of the jar makes the next one cost more.", "after"],
                ] as const
              ).map(([n, title, body, href], i) => {
                const current = pool.trades.length > 0 ? 2 : 0;
                return (
                  <li key={n} className="flex items-start gap-3">
                    <a
                      href={`#${href}`}
                      aria-current={current === i ? "step" : undefined}
                      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-bold ${current === i ? "bg-black text-white dark:bg-white dark:text-black" : "bg-black/[0.06] dark:bg-white/10"}`}
                    >
                      {n}
                    </a>
                    <span className="min-w-0 pt-2">
                      <span className="block font-bold leading-tight">{title}</span>
                      <span className="mt-0.5 block text-gray-500 dark:text-white/45">{body}</span>
                    </span>
                  </li>
                );
              })}
            </ol>

            <section className="mt-11 border-t-[3px] border-black pt-4 dark:border-white" aria-labelledby="s1">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 id="s1" className="text-2xl font-bold tracking-tight">
                  {advanced ? "Fill the jar" : "Use a real token"}
                </h2>
                <button
                  type="button"
                  className={btnSecondary}
                  style={{ minHeight: 44 }}
                  aria-expanded={advanced}
                  onClick={() => setAdvanced((v) => !v)}
                >
                  {advanced ? "Hide advanced" : "Advanced"}
                </button>
              </div>
              {advanced ? (
              <>
              <div className="flex flex-col gap-3 border-b border-black/10 pb-3 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
                <span id="modeLbl" className="font-medium">
                  How do you want to start?
                </span>
                <div role="group" aria-labelledby="modeLbl" className="grid grid-cols-2 gap-2 sm:flex">
                  <button type="button" aria-pressed={pool.mode === "pool"} className={`${pool.mode === "pool" ? segOn : segOff} h-full`} onClick={() => onMode("pool")}>
                    I set the pool
                  </button>
                  <button type="button" aria-pressed={pool.mode === "mcap"} className={`${pool.mode === "mcap" ? segOn : segOff} h-full`} onClick={() => onMode("mcap")}>
                    I pick the market cap
                  </button>
                </div>
              </div>
              <p className="mb-1 mt-3 text-base text-gray-500 dark:text-white/45">{help}</p>
              </>
              ) : (
              <p className="text-base text-gray-500 dark:text-white/45">
                Or paste a token below. The jars already have numbers, so you can buy first.
              </p>
              )}

              <form
                className="mt-4 border-b border-black/10 pb-5 dark:border-white/10"
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadPool(address);
                }}
              >
                <h3 className="text-lg font-bold tracking-tight">Load a real pool</h3>
                <p className="mt-1 max-w-[40em] text-base text-gray-500 dark:text-white/45">
                  Paste a token mint or a pool address. The jars fill with that pool&apos;s tokens and money. A buy here is a
                  simulation, no real trade.
                </p>
                <div className="mt-3 flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center">
                  <input
                    id="amm-mint"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Token mint or pool address"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="Token mint or pool address"
                    className="min-w-0 flex-1 border-0 border-b-2 border-black bg-transparent px-0.5 py-2 font-[inherit] text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 dark:border-white dark:text-white"
                  />
                  <button type="submit" className={`${btnPrimary} w-full min-[480px]:w-auto`} disabled={loadingPool}>
                    {loadingPool ? "Loading" : "Load"}
                  </button>
                </div>
                {loadErr ? (
                  <p className="mt-2.5 text-[0.9rem] font-medium" role="alert">
                    ⚠ {loadErr}
                  </p>
                ) : null}
                {loaded ? (
                  <div className="mt-3 text-[0.95rem] leading-snug">
                    <p>
                      <b>
                        {loaded.symbol}
                        {loaded.name ? ` · ${loaded.name}` : ""}
                      </b>
                    </p>
                    <p className="mt-1 text-gray-500 dark:text-white/45">
                      {dexLabel(loaded.dex, loaded.labels)} · {fmt(loaded.tokensInPool)} {loaded.symbol} next to{" "}
                      {fmt(loaded.quoteInPool)} {loaded.quoteSymbol} ({usd(loaded.quoteInPool * loaded.quoteUsd)}).{" "}
                      <a
                        href={loaded.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-dotted underline-offset-2"
                      >
                        View the pool
                      </a>
                    </p>
                    {loaded.constantProduct ? null : (
                      <p className="mt-1">
                        This pool isn&apos;t a plain x × y = k jar (concentrated liquidity), so the curve is only a sketch.
                      </p>
                    )}
                  </div>
                ) : null}
              </form>

              {advanced && (
              <>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-black/10 py-3.5 dark:border-white/10">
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
                <input
                  id="amm-supply"
                  className={`${numInput} ${bad("supply") ? "underline decoration-wavy decoration-2 underline-offset-4" : ""}`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={bad("supply") || undefined}
                  value={supplyStr}
                  onChange={(e) => onSupply(e.target.value)}
                  onBlur={() => reformat(supplyStr, setSupplyStr)}
                />
                <input
                  className="amm-range col-span-2 w-full text-current"
                  type="range"
                  min={SLIDERS.supply.min}
                    max={supplyCeil}
                  step={0.01}
                  value={supplySlider}
                  aria-label="All tokens that exist, slider"
                  onChange={(e) => onSupplySlide(Number(e.target.value))}
                />
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-black/10 py-3.5 dark:border-white/10">
                <label htmlFor="amm-x" className="min-w-0 font-medium leading-snug">
                  Tokens put in the pool (
                  <Tip id="t-x" text="x is how many tokens are sitting in the pool right now, waiting to be bought.">
                    x
                  </Tip>
                  )
                </label>
                <input
                  id="amm-x"
                  className={`${numInput} ${bad("x") ? "underline decoration-wavy decoration-2 underline-offset-4" : ""}`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={bad("x") || undefined}
                  value={xStr}
                  onChange={(e) => onX(e.target.value)}
                  onBlur={() => reformat(xStr, setXStr)}
                />
                <input
                  className="amm-range col-span-2 w-full text-current"
                  type="range"
                  min={SLIDERS.x.min}
                    max={xCeil}
                  step={0.01}
                  value={xSlider}
                  aria-label="Tokens put in the pool, slider"
                  onChange={(e) => onXSlide(Number(e.target.value))}
                />
                {view.xHint ? <p className="col-span-2 text-sm text-gray-500 dark:text-white/45">{view.xHint}</p> : null}
              </div>

              {pool.mode === "mcap" && (
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-black/10 py-3.5 dark:border-white/10">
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
                  <input
                    id="amm-mc"
                    className={`${numInput} ${bad("mc") ? "underline decoration-wavy decoration-2 underline-offset-4" : ""}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={bad("mc") || undefined}
                    value={mcStr}
                    onChange={(e) => onMc(e.target.value)}
                    onBlur={() => reformat(mcStr, setMcStr)}
                  />
                  <input
                    className="amm-range col-span-2 w-full text-current"
                    type="range"
                    min={SLIDERS.mc.min}
                    max={SLIDERS.mc.max}
                    step={0.01}
                    value={mcSlider}
                    aria-label="Market cap you want, slider"
                    onChange={(e) => onMcSlide(Number(e.target.value))}
                  />
                  {view.mcHint ? <p className="col-span-2 text-sm text-gray-500 dark:text-white/45">{view.mcHint}</p> : null}
                </div>
              )}

              {pool.mode === "pool" && (
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-black/10 py-3.5 dark:border-white/10">
                  <label htmlFor="amm-y" className="min-w-0 font-medium leading-snug">
                    {unit} put in the pool (
                    <Tip id="t-y" text="y is how much money (SOL or dollars) is sitting in the pool, ready to pay people who sell tokens back.">
                      y
                    </Tip>
                    )
                  </label>
                  <input
                    id="amm-y"
                    className={`${numInput} ${bad("y") ? "underline decoration-wavy decoration-2 underline-offset-4" : ""}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={bad("y") || undefined}
                    value={yStr}
                    onChange={(e) => onY(e.target.value)}
                    onBlur={() => reformat(yStr, setYStr)}
                  />
                  <input
                    className="amm-range col-span-2 w-full text-current"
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

              <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <span id="quoteLbl" className="font-medium">
                  Money in the pool is counted in
                </span>
                <div role="group" aria-labelledby="quoteLbl" className="grid w-full grid-cols-2 gap-2 sm:w-auto">
                  <button type="button" aria-pressed={pool.quote === "SOL"} className={pool.quote === "SOL" ? segOn : segOff} onClick={() => onQuote("SOL")}>
                    {pool.quoteSymbol}
                  </button>
                  <button type="button" aria-pressed={pool.quote === "USD"} className={pool.quote === "USD" ? segOn : segOff} onClick={() => onQuote("USD")}>
                    USD
                  </button>
                </div>
              </div>

              {pool.quote === "SOL" && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/10 py-3 dark:border-white/10">
                  <label htmlFor="amm-sol" className="font-medium">
                    Price of 1 {pool.quoteSymbol} in dollars
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="font-bold">$</span>
                    <input
                      id="amm-sol"
                      className={`${numInput} w-[7em] ${bad("sol") ? "underline decoration-wavy decoration-2 underline-offset-4" : ""}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={bad("sol") || undefined}
                      value={solStr}
                      onChange={(e) => onSol(e.target.value)}
                      onBlur={() => reformat(solStr, setSolStr)}
                    />
                  </div>
                </div>
              )}

              {view.errors.length > 0 && (
                <p className="mt-2.5 text-[0.9rem] font-medium" role="alert">
                  ⚠ {view.errors.join(" ")}
                </p>
              )}

              {view.solved && <SolvedBlock solved={view.solved} symbol={pool.quoteSymbol} />}
              </>
              )}
            </section>

            {advanced && (
            <section className="mt-11 border-t-[3px] border-black pt-4 dark:border-white" aria-labelledby="s2">
              <Step kicker="DETAIL" title="The numbers" id="s2" />
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] border-t border-black/10 dark:border-white/10">
                <dt className="border-b border-black/10 py-3 pr-3 font-medium dark:border-white/10">
                  <Tip id="t-price" text="The price of one token is simply the money in the pool divided by the tokens in the pool (y ÷ x).">
                    Price
                  </Tip>
                  <span className="mt-0.5 block text-base font-normal text-gray-500 dark:text-white/45">how much money for one token</span>
                  <span className="block text-sm font-normal text-gray-500 dark:text-white/45">y ÷ x</span>
                </dt>
                <dd className="m-0 max-w-[62%] border-b border-black/10 py-3 text-right font-bold tabular-nums dark:border-white/10">
                  {view.ok ? view.priceUsd : "Set both jars above zero."}
                  {view.ok && view.priceQuote ? <small className="mt-0.5 block text-base font-normal text-gray-500 dark:text-white/45">{view.priceQuote}</small> : null}
                </dd>

                <dt className="border-b border-black/10 py-3 pr-3 font-medium dark:border-white/10">
                  <Tip id="t-mc" text="Market cap is the price of one token times every token that exists, like pricing a whole jar of marbles from the price of one.">
                    Price of every token
                  </Tip>
                  <span className="mt-0.5 block text-sm font-normal text-gray-500 dark:text-white/45">market cap</span>
                </dt>
                <dd className="m-0 max-w-[62%] border-b border-black/10 py-3 text-right font-bold tabular-nums dark:border-white/10">
                  {view.ok ? view.mcap : "Set both jars above zero."}
                  {view.ok && view.mcapQ ? <small className="mt-0.5 block text-base font-normal text-gray-500 dark:text-white/45">{view.mcapQ}</small> : null}
                </dd>

                <dt className="border-b border-black/10 py-3 pr-3 font-medium dark:border-white/10">
                  <Tip id="t-k" text="k is tokens times money (x × y), a magic number the pool keeps the same whenever someone trades.">
                    Pool constant
                  </Tip>
                  <span className="mt-0.5 block text-sm font-normal text-gray-500 dark:text-white/45">k, tokens × money</span>
                </dt>
                <dd className="m-0 max-w-[62%] border-b border-black/10 py-3 text-right font-bold tabular-nums dark:border-white/10">{view.ok ? view.k : "Set both jars above zero."}</dd>

                <dt className="border-b border-black/10 py-3 pr-3 font-medium dark:border-white/10">
                  What&apos;s in the jars
                  <span className="mt-0.5 block text-sm font-normal text-gray-500 dark:text-white/45">balances</span>
                </dt>
                <dd className="m-0 max-w-[62%] border-b border-black/10 py-3 text-right font-bold tabular-nums dark:border-white/10">
                  {view.balX}
                  {view.balY ? <small className="mt-0.5 block text-sm font-normal text-gray-500 dark:text-white/45">{view.balY}</small> : null}
                </dd>
              </dl>
            </section>
            )}

            <section id="look" className="mt-11 border-t-[3px] border-black pt-4 dark:border-white" aria-labelledby="s3">
              <Step kicker="1" title="Look at the pool" id="s3" />
              <p className="mb-4 text-3xl font-bold tabular-nums tracking-tight">
                {view.ok ? view.priceUsd : "Set both jars above zero."}
              </p>
              <p className="-mt-3 mb-4 text-gray-500 dark:text-white/45">
                Price of one token
                <span className="mt-0.5 block text-sm">money ÷ tokens</span>
              </p>
              <div className="grid items-end gap-7 sm:grid-cols-[1fr_1.25fr]">
                <div className="min-w-0">
                  <div className="grid h-[220px] grid-cols-2 gap-3 sm:h-[260px] sm:gap-5">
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
                  <p className="mt-2.5 text-base text-gray-500 dark:text-white/45">
                    The bars are drawn in dollars, so you can compare the jars. At today&apos;s price they are the same height.
                  </p>
                </div>
                <div className="min-w-0">
                  <Curve ok={view.ok} curve={curve} quote={unit} />
                  <p className="mt-2.5 text-base text-gray-500 dark:text-white/45">
                    Every spot on this curve is the same pool constant
                    <span className="text-sm"> (k)</span>. Buying slides the dot left and up: fewer tokens, more money, higher price.
                  </p>
                </div>
              </div>
            </section>

            <section id="buy" className="mt-11 border-t-[3px] border-black pt-4 dark:border-white" aria-labelledby="s4">
              <Step kicker="2" title="Buy some" id="s4" />
              {loaded ? <p className="mb-3 font-medium">Simulation, no real trade.</p> : null}
              <p className="mb-3 text-base text-gray-500 sm:hidden dark:text-white/45">
                The Buy button stays at the bottom of the screen.
              </p>
              <div className="hidden flex-wrap items-end gap-3.5 sm:flex">
                <div className="min-w-0 flex-1 basis-[min(100%,12rem)]">
                  <label htmlFor="amm-spend" className="mb-1 block font-medium">
                    Dollars to spend
                  </label>
                  <div className="flex items-baseline gap-1 border-b-2 border-black dark:border-white">
                    <span className="font-bold">$</span>
                    <input
                      id="amm-spend"
                      className="w-full border-0 bg-transparent py-1 font-[inherit] text-[1.4rem] tabular-nums text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 dark:text-white"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      spellCheck={false}
                      value={spendStr}
                      onChange={(e) => setSpendStr(e.target.value)}
                      onBlur={() => reformat(spendStr, setSpendStr)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") doBuy(parseNum(spendStr));
                      }}
                    />
                  </div>
                </div>
                <button type="button" className={btnPrimary} onClick={() => doBuy(parseNum(spendStr))}>
                  Buy tokens
                </button>
              </div>
              <div className="mt-3 hidden flex-wrap gap-2 sm:flex" aria-label="Quick amounts">
                {[
                  [10, "$10"],
                  [100, "$100"],
                  [1000, "$1,000"],
                  [5000, "$5,000"],
                ].map(([amt, label]) => (
                  <button
                    key={label}
                    type="button"
                    className={btnUtility}
                    style={{ minHeight: 44 }}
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
              <label className="mt-3.5 flex min-h-11 cursor-pointer items-center gap-2 text-[0.95rem]">
                <input
                  type="checkbox"
                  className="h-[18px] w-[18px] accent-purple-500"
                  checked={pool.fee}
                  onChange={(e) => put({ ...pool, fee: e.target.checked }, false)}
                />
                Take a 0.3% trading fee (kept in the pool, like many real pools)
              </label>
              {buyErr ? (
                <p className="mt-2.5 text-[0.9rem] font-medium" role="alert">
                  ⚠ {buyErr}
                </p>
              ) : null}
              {pool.last && <Result t={pool.last} quote={unit} />}
            </section>

            <section className="mt-11 border-t-[3px] border-black pt-4 dark:border-white" aria-labelledby="s5">
              <Step kicker="LOG" title="Your trades" id="s5" />
              {pool.trades.length === 0 ? (
                <p className="text-gray-500 dark:text-white/45">No trades yet. Buy something above.</p>
              ) : (
                <History trades={pool.trades} qu={qu} />
              )}
              <div className="mt-3.5 flex flex-wrap items-center gap-3">
                <p className="text-sm text-gray-500 dark:text-white/45">
                  {pool.trades.length > 0
                    ? `${pool.trades.length} ${pool.trades.length === 1 ? "trade" : "trades"} since the pool was set.`
                    : ""}
                </p>
                <button type="button" className={`${btnSecondary} ml-auto`} onClick={() => applyFresh(freshPool(pool))}>
                  Reset pool
                </button>
              </div>
            </section>

            <footer className="mt-14 border-t border-black/10 pt-4 dark:border-white/10">
              <p className="text-base text-gray-500 dark:text-white/45">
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
            <div className="h-36 sm:hidden" aria-hidden="true" />
          </PageTransition>
        </main>
        <div
          className="fixed inset-x-0 z-[85] border-t border-black/10 bg-white/95 px-3 pt-2 backdrop-blur sm:hidden dark:border-white/10 dark:bg-black/95"
          style={{ bottom: "calc(3.75rem + env(safe-area-inset-bottom))", paddingBottom: "0.5rem" }}
        >
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-baseline gap-1 border-b-2 border-black dark:border-white">
              <span className="font-bold">$</span>
              <input
                id="amm-spend-mobile"
                aria-label="Dollars to spend"
                className="min-h-11 w-full border-0 bg-transparent py-1 text-base tabular-nums text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 dark:text-white"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={spendStr}
                onChange={(e) => setSpendStr(e.target.value)}
                onBlur={() => reformat(spendStr, setSpendStr)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") doBuy(parseNum(spendStr));
                }}
              />
            </div>
            <button type="button" className={btnPrimary} onClick={() => doBuy(parseNum(spendStr))}>
              Buy
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2" aria-label="Quick amounts">
            {[
              [10, "$10"],
              [100, "$100"],
              [1000, "$1,000"],
              [5000, "$5,000"],
            ].map(([amt, label]) => (
              <button
                key={label}
                type="button"
                className={btnUtility}
                style={{ minHeight: 44 }}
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
      </div>
    </Tips.Provider>
  );
}

function SolvedBlock({ solved, symbol }: { solved: Solved; symbol: string }) {
  if (!solved.ok) {
    return (
      <p className="mt-4 border-l-[5px] border-purple-500 pl-4 text-lg leading-snug" aria-live="polite">
        Fix the settings above to see how much money the pool needs.
      </p>
    );
  }
  return (
    <p className="mt-4 border-l-[5px] border-purple-500 pl-4 text-lg leading-snug" aria-live="polite">
      To start at a <b>{solved.mcap} market cap</b>, put{" "}
      <b className="text-purple-600 dark:text-purple-400">{solved.money}</b> next to your <b>{solved.tokens} tokens</b>.
      <span className="mt-1 block text-sm font-normal text-gray-500 dark:text-white/45">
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
      <div className="relative min-h-0 flex-1 overflow-hidden border-x-[3px] border-b-[3px] border-current">
        <div
          className={`amm-fill absolute inset-x-0 bottom-0 ${hatch ? "" : "bg-purple-500"}`}
          style={{
            height: `${Math.max(0, Math.min(100, height))}%`,
            backgroundImage: hatch ? "repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 9px)" : undefined,
          }}
        />
      </div>
      <div className="mt-2 text-base leading-snug">
        <b className="block tabular-nums">{value}</b>
        <span className="text-gray-500 dark:text-white/45">{caption}</span>
      </div>
    </div>
  );
}

function Curve({ ok, curve, quote }: { ok: boolean; curve: ReturnType<typeof curveModel>; quote: string }) {
  const { W, H, L, R, T, B } = CURVE;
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
          <line className="stroke-current" strokeWidth={2} x1={L} y1={T} x2={L} y2={H - B} />
          <line className="stroke-current" strokeWidth={2} x1={L} y1={H - B} x2={W - R} y2={H - B} />
          <path className="fill-none stroke-current" strokeWidth={2.5} d={curve.d} />
          <text x={(L + W - R) / 2} y={H - 10} textAnchor="middle" fontSize={12} fill="currentColor">
            tokens in pool (x) →
          </text>
          <text
            transform={`translate(28 ${(T + H - B) / 2}) rotate(-90)`}
            textAnchor="middle"
            fontSize={12}
            fill="currentColor"
          >
            {quote} in pool (y) →
          </text>
          {curve.trails.map((pt, i) => (
            <circle key={i} className="fill-gray-500" cx={pt.cx} cy={pt.cy} r={3} />
          ))}
          <line className="amm-guide stroke-purple-500" strokeDasharray="3 4" strokeWidth={1.5} x1={L} y1={curve.cy} x2={curve.cx} y2={curve.cy} />
          <line className="amm-guide stroke-purple-500" strokeDasharray="3 4" strokeWidth={1.5} x1={curve.cx} y1={H - B} x2={curve.cx} y2={curve.cy} />
          <circle className="amm-dot fill-purple-500 stroke-current" strokeWidth={2} cx={curve.cx} cy={curve.cy} r={7} />
          <text x={curve.nowX} y={curve.nowY} fontSize={12} fontWeight={700} fill="currentColor">
            now
          </text>
        </>
      ) : (
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="currentColor">
          Set both jars above zero to see the curve.
        </text>
      )}
    </svg>
  );
}

function Result({ t, quote }: { t: NonNullable<Pool["last"]>; quote: string }) {
  return (
    <div className="mt-5 border-l-[5px] border-purple-500 pl-4" aria-live="polite">
      <p className="mb-2.5 text-[1.15rem]">
        You spent <b>{usd(t.dollars)}</b> and got <b>{fmt(t.out)} tokens</b>. The price went up{" "}
        <b className="text-purple-600 dark:text-purple-400">{pct(t.move)}</b>.
      </p>
      <p id="after" className="text-base leading-snug">
        {whatHappened(t)}
      </p>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] text-[0.97rem]">
        <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">Price before</dt>
        <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums dark:border-white/15">{usd(t.before * t.qu)}</dd>
        <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">Average price you paid</dt>
        <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums dark:border-white/15">{usd((t.qIn / t.out) * t.qu)}</dd>
        <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">
          <Tip id="t-slip" text="Slippage is how much more you paid per token than the price showing before you bought, because your own buy pushed the price up.">
            Price impact
          </Tip>
          <span className="mt-0.5 block text-sm font-normal text-gray-500 dark:text-white/45">slippage, how much extra you paid per token</span>
        </dt>
        <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums dark:border-white/15">{pct(t.slip)}</dd>
        <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">Price after</dt>
        <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums dark:border-white/15">
          {usd(t.after * t.qu)} <span className="font-normal">({fmt(t.after)} {quote})</span>
        </dd>
        <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">Price move (before → after)</dt>
        <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums text-purple-600 dark:border-white/15 dark:text-purple-400">{pct(t.move)}</dd>
        {t.feeOn && (
          <>
            <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">Fee taken (0.3%)</dt>
            <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums dark:border-white/15">
              {fmt(t.fee)} {quote}
            </dd>
          </>
        )}
        <dt className="border-b border-dashed border-black/15 py-1.5 pr-3 dark:border-white/15">Pool now</dt>
        <dd className="m-0 border-b border-dashed border-black/15 py-1.5 text-right font-medium tabular-nums dark:border-white/15">
          {fmt(t.x)} tokens · {fmt(t.y)} {quote}
        </dd>
      </dl>
    </div>
  );
}

function History({ trades, qu }: { trades: Pool["trades"]; qu: number }) {
  return (
    <>
      <ul className="divide-y divide-black/10 sm:hidden dark:divide-white/10">
        {trades.map((t) => (
          <li key={t.n} className="py-2.5 text-base leading-relaxed">
            <b>#{t.n}</b> · spent {usd(t.dollars)} → got <b>{fmt(t.out)}</b> tokens
            <br />
            price after {usd(t.after * qu)} · price impact {pct(t.slip)} · move{" "}
            <span className="text-purple-600 dark:text-purple-400">{pct(t.move)}</span>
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
              <td className="border-b border-black/10 py-2 text-left dark:border-white/10">{t.n}</td>
              <td className="border-b border-black/10 py-2 text-right dark:border-white/10">{usd(t.dollars)}</td>
              <td className="border-b border-black/10 py-2 text-right dark:border-white/10">{fmt(t.out)}</td>
              <td className="border-b border-black/10 py-2 text-right dark:border-white/10">{usd(t.after * qu)}</td>
              <td className="border-b border-black/10 py-2 text-right dark:border-white/10">{pct(t.slip)}</td>
              <td className="border-b border-black/10 py-2 text-right text-purple-600 dark:border-white/10 dark:text-purple-400">{pct(t.move)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
