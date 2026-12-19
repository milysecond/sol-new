"use client";

import { useEffect, useRef, useState } from "react";
import { fmtNum, terminal, TIMEFRAMES, type Candle, type Timeframe } from "@/lib/vibed-terminal";
import { ErrorBox } from "@/components/terminal/terminal-ui";

type ChartApi = {
  remove: () => void;
  timeScale: () => { fitContent: () => void };
  applyOptions: (o: Record<string, unknown>) => void;
};
type SeriesApi = { setData: (d: unknown[]) => void };

function isDarkTheme() {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

function chartTheme(dark: boolean) {
  return {
    layout: { textColor: dark ? "rgba(255,255,255,0.6)" : "rgba(17,24,39,0.65)" },
    grid: {
      vertLines: { color: dark ? "rgba(255,255,255,0.04)" : "rgba(17,24,39,0.06)" },
      horzLines: { color: dark ? "rgba(255,255,255,0.04)" : "rgba(17,24,39,0.06)" },
    },
  };
}

/** Candle chart (lightweight-charts, loaded on demand so it stays out of other pages' bundles). */
export function PriceChart({ mint, accent }: { mint: string; accent: string }) {
  const [tf, setTf] = useState<Timeframe>("5m");
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [ready, setReady] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<{ chart: ChartApi; candles: SeriesApi; volume: SeriesApi } | null>(null);
  const [dark, setDark] = useState(true);

  // Follow the site theme (html.dark), including toggles while the chart is open.
  useEffect(() => {
    const sync = () => setDark(isDarkTheme());
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    setCandles(null);
    setErr(null);
    const load = (first: boolean) =>
      terminal
        .candles(mint, tf, ac.signal)
        .then(setCandles)
        .catch((e: Error) => first && e.name !== "AbortError" && setErr(e.message));
    load(true);
    const id = setInterval(() => load(false), 30_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [mint, tf, reload]);

  // Create the chart once.
  useEffect(() => {
    let disposed = false;
    let ro: ResizeObserver | null = null;
    import("lightweight-charts").then((lc) => {
      if (disposed || !box.current) return;
      const el = box.current;
      const c = lc.createChart(el, {
        width: el.clientWidth,
        height: el.clientHeight,
        layout: { background: { type: lc.ColorType.Solid, color: "transparent" }, textColor: "rgba(255,255,255,0.6)", attributionLogo: false },
        grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
        crosshair: { mode: lc.CrosshairMode.Normal },
        localization: { priceFormatter: (p: number) => fmtNum(p) },
      });
      const cs = c.addSeries(lc.CandlestickSeries, {
        upColor: "#34d399",
        downColor: "#f87171",
        borderVisible: false,
        wickUpColor: "#34d399",
        wickDownColor: "#f87171",
        priceFormat: { type: "custom", formatter: (p: number) => fmtNum(p), minMove: 1e-12 },
      });
      const vs = c.addSeries(lc.HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, color: "rgba(255,255,255,0.15)" });
      c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      cs.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
      chart.current = { chart: c as unknown as ChartApi, candles: cs as unknown as SeriesApi, volume: vs as unknown as SeriesApi };
      ro = new ResizeObserver(() => c.applyOptions({ width: el.clientWidth, height: el.clientHeight }));
      ro.observe(el);
      c.applyOptions(chartTheme(isDarkTheme()));
      setReady((n) => n + 1);
    });
    return () => {
      disposed = true;
      ro?.disconnect();
      chart.current?.chart.remove();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.chart.applyOptions(chartTheme(dark));
  }, [dark, ready]);

  useEffect(() => {
    const c = chart.current;
    if (!c || !candles) return;
    const seen = new Set<number>();
    const rows = candles.filter((k) => Number.isFinite(k.t) && !seen.has(k.t) && seen.add(k.t)).sort((a, b) => a.t - b.t);
    c.candles.setData(rows.map((k) => ({ time: k.t, open: k.o, high: k.h, low: k.l, close: k.c })));
    c.volume.setData(rows.map((k) => ({ time: k.t, value: k.v, color: k.c >= k.o ? "rgba(52,211,153,0.35)" : "rgba(248,113,113,0.35)" })));
    c.chart.timeScale().fitContent();
  }, [candles, ready]);

  return (
    <section aria-label="Price chart" className="rounded-3xl border border-white/10 bg-white/[0.02] p-3">
      <div role="tablist" aria-label="Timeframe" className="mb-2 flex gap-1 overflow-x-auto">
        {TIMEFRAMES.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === tf}
            onClick={() => setTf(t)}
            className={"min-h-[44px] min-w-[48px] rounded-full px-3 text-sm font-bold " + (t === tf ? "text-white" : "text-white/60 hover:bg-white/[0.08]")}
            style={t === tf ? { background: accent } : undefined}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="relative h-[300px] sm:h-[420px]">
        <div ref={box} className="absolute inset-0" />
        {!candles && !err && <div className="absolute inset-0 animate-pulse rounded-2xl bg-white/[0.05]" aria-label="Loading chart" role="status" />}
        {candles && candles.length === 0 && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/50">No chart data yet.</p>}
        {err && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <ErrorBox msg={err} onRetry={() => setReload((n) => n + 1)} />
          </div>
        )}
      </div>
    </section>
  );
}
