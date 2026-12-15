/**
 * Constant-product pool playground (x * y = k).
 * Math and formatting are ported from the single-file demo so the numbers match:
 * price = y / x, k = x * y, fee stays in the pool, market-cap mode solves for y.
 */

export type Quote = "SOL" | "USD";
export type Mode = "pool" | "mcap";

export type Trade = {
  n: number;
  dollars: number;
  qIn: number;
  out: number;
  fee: number;
  /** Whether the 0.3% fee switch was on for this trade. */
  feeOn: boolean;
  before: number;
  after: number;
  slip: number;
  move: number;
  x: number;
  y: number;
  /** Dollars per 1 unit of quote at the moment of the trade (result panel is frozen). */
  qu: number;
};

export type Pool = {
  supply: number;
  x0: number;
  y0: number;
  quote: Quote;
  /** Ticker of the quote token. "SOL" in the teaching jar; "USDC" (or anything else) after a live load. */
  quoteSymbol: string;
  /** Dollars for one unit of `quoteSymbol`. The field is named solUsd because the teaching jar quotes SOL. */
  solUsd: number;
  mode: Mode;
  mcap: number;
  x: number;
  y: number;
  fee: boolean;
  trades: Trade[];
  trail: { x: number; y: number }[];
  last: Trade | null;
  /** Bumps whenever the setup changes so the jar scale starts over. */
  rev: number;
};

export const SLIDERS = {
  supply: { min: 3, max: 9 },
  x: { min: 0, max: 9 },
  y: { min: -2, max: 7 },
  mc: { min: 0, max: 10 },
} as const;

export const INITIAL_POOL: Pool = {
  supply: 1e6,
  x0: 5e5,
  y0: 100,
  quote: "SOL",
  quoteSymbol: "SOL",
  solUsd: 150,
  mode: "pool",
  mcap: 5e4,
  x: 5e5,
  y: 100,
  fee: false,
  trades: [],
  trail: [],
  last: null,
  rev: 0,
};

export type Field = "supply" | "x" | "y" | "mc" | "sol";

export function price(x: number, y: number): number {
  return y / x;
}

export function k(x: number, y: number): number {
  return x * y;
}

/** Buy with quoteIn units of quote. feeRate e.g. 0.003. Fee stays in the pool. */
export function buy(x: number, y: number, quoteIn: number, feeRate: number) {
  const kVal = x * y;
  const fee = quoteIn * feeRate;
  const inEff = quoteIn - fee;
  const newX = kVal / (y + inEff);
  const out = x - newX;
  const newY = y + quoteIn;
  return {
    out,
    newX,
    newY,
    fee,
    inEff,
    oldPrice: y / x,
    newPrice: newY / newX,
    curvePriceAfter: (y + inEff) / newX,
  };
}

/** "1,000,000.5" or "$ 1,000" → number. Anything else → NaN. */
export function parseNum(str: unknown): number {
  if (typeof str === "number") return str;
  const v = String(str == null ? "" : str)
    .trim()
    .replace(/[$\s]/g, "");
  if (v === "") return NaN;
  if (!/^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d*)?$|^[-+]?\.\d+$/.test(v)) return NaN;
  return Number(v.replace(/,/g, ""));
}

/** Editable input, en-AU (commas, dot decimal). Enough fraction digits that it isn't rounded to 0. */
export function inputFmt(n: number): string {
  if (!Number.isFinite(n)) return "";
  for (let d = 6; d <= 20; d++) {
    const s = n.toLocaleString("en-AU", { maximumFractionDigits: d, useGrouping: true });
    if (Number(s.replace(/,/g, "")) !== 0 || d === 20) return s;
  }
  return "";
}

export function fromSlider(v: number): number {
  const n = 10 ** v;
  return n >= 1000 ? Math.round(n) : Number(n.toPrecision(4));
}

export function clampLog(v: number, min: number, max: number): number {
  const s = Math.log10(v);
  return Math.min(Math.max(s, min), max);
}

/** Quote needed so that price * supply = mcapUsd. */
export function quoteForMcap(mcapUsd: number, supply: number, x: number, quoteUsdPrice: number) {
  const priceUsd = mcapUsd / supply;
  return { priceUsd, yUsd: priceUsd * x, y: (priceUsd * x) / quoteUsdPrice };
}

export function quoteUsdOf(quote: Quote, solUsd: number): number {
  return quote === "SOL" ? solUsd : 1;
}

/** What to print next to a balance: the quote ticker, or "USD" when the jar is counted in dollars. */
export function moneyName(p: Pick<Pool, "quote" | "quoteSymbol">): string {
  return p.quote === "USD" ? "USD" : p.quoteSymbol || "SOL";
}

export function fmt(n: number, sig?: number): string {
  if (!Number.isFinite(n)) return "\u2013";
  const a = Math.abs(n);
  if (a === 0) return "0";
  if (a >= 1e15) return n.toExponential(3);
  if (a >= 1000) return n.toLocaleString("en-AU", { maximumFractionDigits: a >= 1e6 ? 0 : 2 });
  if (a >= 1) return n.toLocaleString("en-AU", { maximumSignificantDigits: sig || 6 });
  if (a >= 1e-6) return n.toLocaleString("en-AU", { maximumSignificantDigits: sig || 4 });
  const dec = Math.min(20, Math.ceil(-Math.log10(a)) + 3);
  return n.toLocaleString("en-AU", { maximumFractionDigits: dec });
}

export function usd(n: number): string {
  if (!Number.isFinite(n)) return "\u2013";
  const a = Math.abs(n);
  if (a === 0) return "$0.00";
  if (a >= 1e15) return "$" + n.toExponential(3);
  if (a >= 1) return "$" + n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 0.01) return "$" + n.toLocaleString("en-AU", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  if (a >= 1e-6) return "$" + n.toLocaleString("en-AU", { maximumSignificantDigits: 4 });
  const dec = Math.min(20, Math.ceil(-Math.log10(a)) + 3);
  return "$" + n.toLocaleString("en-AU", { maximumFractionDigits: dec });
}

export function pct(n: number): string {
  return (n >= 0 ? "+" : "") + n.toLocaleString("en-AU", { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + "%";
}

/** One sentence after a buy, using the trade's own numbers. */
export function whatHappened(t: { out: number; before: number; after: number; qu: number; move: number }): string {
  return `You took ${fmt(t.out)} tokens out of the jar, so each one left costs more: ${usd(t.before * t.qu)} became ${usd(t.after * t.qu)} (${pct(t.move)}).`;
}

export function validateSetup(p: Pool): { errors: string[]; bad: Field[] } {
  const errors: string[] = [];
  const bad: Field[] = [];
  if (!Number.isFinite(p.supply) || p.supply <= 0) {
    errors.push("Total supply must be a number bigger than zero.");
    bad.push("supply");
  }
  if (!Number.isFinite(p.x0) || p.x0 <= 0) {
    errors.push("Tokens in the pool must be a number bigger than zero.");
    bad.push("x");
  }
  if (p.mode === "pool" && (!Number.isFinite(p.y0) || p.y0 <= 0)) {
    errors.push(`${moneyName(p)} in the pool must be a number bigger than zero.`);
    bad.push("y");
  }
  if (p.mode === "mcap" && (!Number.isFinite(p.mcap) || p.mcap <= 0)) {
    errors.push("The market cap must be a number of dollars bigger than zero.");
    bad.push("mc");
  }
  if (Number.isFinite(p.x0) && Number.isFinite(p.supply) && p.x0 > p.supply) {
    errors.push("You can't put more tokens in the pool than exist. Lower the pool tokens or raise the total supply.");
    bad.push("x");
  }
  if (p.quote === "SOL" && (!Number.isFinite(p.solUsd) || p.solUsd <= 0)) {
    errors.push(`The ${p.quoteSymbol || "SOL"} price must be a number bigger than zero.`);
    bad.push("sol");
  }
  return { errors, bad };
}

/** Recompute y from the target market cap, then put the pool back at its starting balances. */
export function freshPool(p: Pool): Pool {
  let y0 = p.y0;
  if (p.mode === "mcap") {
    const qu = quoteUsdOf(p.quote, p.solUsd);
    if (
      Number.isFinite(p.mcap) &&
      p.mcap > 0 &&
      Number.isFinite(p.supply) &&
      p.supply > 0 &&
      Number.isFinite(p.x0) &&
      p.x0 > 0 &&
      Number.isFinite(qu) &&
      qu > 0
    ) {
      y0 = quoteForMcap(p.mcap, p.supply, p.x0, qu).y;
    } else {
      y0 = NaN;
    }
  }
  return {
    ...p,
    y0,
    x: p.x0,
    y: y0,
    trades: [],
    trail: [],
    last: null,
    rev: p.rev + 1,
  };
}

/** Keep the pool's dollar value the same when switching SOL ↔ USD (pool mode). */
export function withQuote(p: Pool, q: Quote): Pool {
  if (q === p.quote) return p;
  const usdPerOld = quoteUsdOf(p.quote, p.solUsd);
  let y0 = p.y0;
  if (p.mode === "pool") {
    const yUsd = p.y0 * usdPerOld;
    const usdPerNew = quoteUsdOf(q, p.solUsd);
    y0 = Number((yUsd / usdPerNew).toPrecision(6));
  }
  return freshPool({ ...p, quote: q, y0 });
}

/** Entering market-cap mode seeds the target from the pool's current price. */
export function withMode(p: Pool, m: Mode): Pool {
  if (m === p.mode) return p;
  let mcap = p.mcap;
  if (m === "mcap") {
    const qu = quoteUsdOf(p.quote, p.solUsd);
    if (
      Number.isFinite(p.y0) &&
      p.y0 > 0 &&
      Number.isFinite(p.x0) &&
      p.x0 > 0 &&
      Number.isFinite(p.supply) &&
      p.supply > 0 &&
      Number.isFinite(qu) &&
      qu > 0
    ) {
      mcap = Number(((p.y0 / p.x0) * qu * p.supply).toPrecision(8));
    }
  }
  return freshPool({ ...p, mode: m, mcap });
}

export type Solved =
  | { ok: false }
  | { ok: true; mcap: string; money: string; tokens: string; price: string; sol: string | null };

export type Projection = {
  ok: boolean;
  errors: string[];
  bad: Field[];
  xHint: string;
  mcHint: string;
  solved: Solved | null;
  quoteName: string;
  priceUsd: string;
  priceQuote: string;
  mcap: string;
  mcapQ: string;
  k: string;
  balX: string;
  balY: string;
  barX: number;
  barY: number;
  barXv: string;
  barYv: string;
  barXusd: string;
  barYusd: string;
  maxSideUsd: number;
};

const DASH = "\u2013";

export function project(pool: Pool, maxSideUsd: number): Projection {
  const { errors, bad } = validateSetup(pool);
  const ok = errors.length === 0;
  const qu = quoteUsdOf(pool.quote, pool.solUsd);
  const share =
    Number.isFinite(pool.x0) && Number.isFinite(pool.supply) && pool.supply > 0
      ? (pool.x0 / pool.supply) * 100
      : NaN;
  const xHint = Number.isFinite(share) && share <= 100 ? `${fmt(share, 3)}% of all tokens start in the pool.` : "";
  let mcHint = "";
  if (
    pool.mode === "mcap" &&
    pool.quote === "SOL" &&
    Number.isFinite(pool.mcap) &&
    pool.mcap > 0 &&
    Number.isFinite(pool.solUsd) &&
    pool.solUsd > 0
  ) {
    const sym = pool.quoteSymbol || "SOL";
    mcHint = `${usd(pool.mcap)} is about ${fmt(pool.mcap / pool.solUsd)} ${sym} at $${fmt(pool.solUsd)} per ${sym}.`;
  }

  let solved: Solved | null = null;
  if (pool.mode === "mcap") {
    if (!ok) {
      solved = { ok: false };
    } else {
      const r = quoteForMcap(pool.mcap, pool.supply, pool.x0, qu);
      solved = {
        ok: true,
        mcap: usd(pool.mcap),
        money: pool.quote === "SOL" ? `${fmt(r.y)} ${pool.quoteSymbol || "SOL"}` : usd(r.y),
        tokens: fmt(pool.x0),
        price: usd(r.priceUsd),
        sol: pool.quote === "SOL" ? fmt(r.y / pool.x0) : null,
      };
    }
  }

  const empty: Projection = {
    ok,
    errors,
    bad,
    xHint,
    mcHint,
    solved,
    quoteName: moneyName(pool),
    priceUsd: DASH,
    priceQuote: "",
    mcap: DASH,
    mcapQ: "",
    k: DASH,
    balX: DASH,
    balY: "",
    barX: 0,
    barY: 0,
    barXv: DASH,
    barYv: DASH,
    barXusd: DASH,
    barYusd: DASH,
    maxSideUsd,
  };
  if (!ok || !(pool.x > 0) || !Number.isFinite(pool.y)) return empty;

  const p = price(pool.x, pool.y);
  const pUsd = p * qu;
  const mc = pUsd * pool.supply;
  const xUsd = pool.x * pUsd;
  const yUsd = pool.y * qu;
  const startSide = Math.max(pool.x0 * (pool.y0 / pool.x0) * qu, pool.y0 * qu);
  const max = Math.max(maxSideUsd, startSide, xUsd, yUsd);
  const top = max * 1.15;
  return {
    ...empty,
    priceUsd: usd(pUsd),
    priceQuote: pool.quote === "SOL" ? `${fmt(p)} ${pool.quoteSymbol || "SOL"} per token` : "per token",
    mcap: usd(mc),
    mcapQ: pool.quote === "SOL" ? `${fmt(p * pool.supply)} ${pool.quoteSymbol || "SOL"}` : "",
    k: fmt(k(pool.x, pool.y)),
    balX: `${fmt(pool.x)} tokens`,
    balY: `${fmt(pool.y)} ${moneyName(pool)} · ${usd(pool.y * qu)}`,
    barX: (xUsd / top) * 100,
    barY: (yUsd / top) * 100,
    barXv: fmt(pool.x),
    barYv: fmt(pool.y),
    barXusd: usd(xUsd),
    barYusd: usd(yUsd),
    maxSideUsd: max,
  };
}

export const CURVE = { W: 360, H: 270, L: 64, R: 14, T: 14, B: 40 };

export type CurveModel = {
  d: string;
  cx: number;
  cy: number;
  nowX: number;
  nowY: number;
  trails: { cx: number; cy: number }[];
};

/** Curve of the pool's starting k (x0 * y0). The dot is the live balance, so a fee pushes it off the line. */
export function curveModel(pool: Pool): CurveModel | null {
  if (!(pool.x0 > 0) || !(pool.y0 > 0) || !Number.isFinite(pool.x) || !Number.isFinite(pool.y)) return null;
  const { W, H, L, R, T, B } = CURVE;
  const kVal = pool.x0 * pool.y0;
  const xMax = Math.max(pool.x0, pool.x) * 1.25;
  const yMax = Math.max(pool.y, pool.y0) * 1.6;
  const xMin = Math.max(kVal / yMax, xMax * 0.02);
  const px = (x: number) => L + (x / xMax) * (W - L - R);
  const py = (y: number) => H - B - (y / yMax) * (H - T - B);
  let d = "";
  for (let i = 0; i <= 120; i++) {
    const x = xMin + ((xMax - xMin) * i) / 120;
    const y = kVal / x;
    if (y > yMax) continue;
    d += `${d ? "L" : "M"}${px(x).toFixed(1)} ${py(y).toFixed(1)} `;
  }
  const cx = px(pool.x);
  const cy = py(pool.y);
  return {
    d,
    cx,
    cy,
    nowX: Math.min(cx + 12, W - 90),
    nowY: Math.max(cy - 12, T + 12),
    trails: pool.trail.map((pt) => ({ cx: px(pt.x), cy: py(pt.y) })),
  };
}
