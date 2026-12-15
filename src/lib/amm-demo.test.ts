/** Constant-product playground math. Run: npm run test:amm */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_POOL,
  buy,
  freshPool,
  inputFmt,
  k,
  parseNum,
  project,
  whatHappened,
  withMode,
  withQuote,
} from "./amm-demo";
import {
  buildLivePool,
  helpfulUpstreamError,
  isConstantProduct,
  pairsFromGecko,
  shouldRetryStatus,
  type DexPair,
  type JupiterToken,
} from "./amm-demo-live";

test("parse accepts commas and a leading dollar, rejects junk", () => {
  assert.equal(parseNum("1,000,000.5"), 1000000.5);
  assert.equal(parseNum("$ 1,000"), 1000);
  assert.equal(parseNum(1000), 1000);
  assert.equal(parseNum(""), NaN);
  assert.equal(parseNum("12a"), NaN);
  assert.equal(parseNum("1,00"), NaN);
});

test("inputFmt groups thousands", () => {
  assert.equal(inputFmt(1e6), "1,000,000");
  assert.equal(inputFmt(100), "100");
  assert.equal(inputFmt(Number.NaN), "");
});

test("default pool matches the playground readouts", () => {
  const v = project(INITIAL_POOL, 0);
  assert.equal(v.ok, true);
  assert.equal(v.priceUsd, "$0.0300");
  assert.equal(v.priceQuote, "0.0002 SOL per token");
  assert.equal(v.mcap, "$30,000.00");
  assert.equal(v.mcapQ, "200 SOL");
  assert.equal(v.k, "50,000,000");
  assert.equal(v.balX, "500,000 tokens");
  assert.equal(v.balY, "100 SOL · $15,000.00");
  assert.equal(v.xHint, "50% of all tokens start in the pool.");
  assert.ok(Math.abs(v.barX - v.barY) < 1e-9);
  assert.ok(v.barX > 80 && v.barX < 90);
});

test("market-cap mode solves the quote amount", () => {
  const pool = freshPool({ ...INITIAL_POOL, supply: 5e6, x0: 5e5, mode: "mcap", mcap: 5e4 });
  const v = project(pool, 0);
  assert.equal(v.ok, true);
  assert.equal(v.xHint, "10% of all tokens start in the pool.");
  assert.equal(v.mcHint, "$50,000.00 is about 333.333 SOL at $150 per SOL.");
  assert.equal(v.priceUsd, "$0.0100");
  assert.equal(v.priceQuote, "0.00006667 SOL per token");
  assert.equal(v.mcap, "$50,000.00");
  assert.equal(v.mcapQ, "333.333 SOL");
  assert.equal(v.k, "16,666,667");
  assert.equal(v.balY, "33.3333 SOL · $5,000.00");
  assert.equal(v.solved && v.solved.ok && v.solved.money, "33.3333 SOL");
  assert.equal(v.solved && v.solved.ok && v.solved.sol, "0.00006667");
});

test("a fee-free buy stays on the curve; the fee stays in the pool", () => {
  const x = 5e5;
  const y = 100;
  const qIn = 500 / 150;
  const free = buy(x, y, qIn, 0);
  assert.ok(Math.abs(free.newX * free.newY - k(x, y)) < 1e-6);
  assert.equal(free.newY, y + qIn);
  assert.ok(free.out > 0);
  assert.equal(free.fee, 0);

  const paid = buy(x, y, qIn, 0.003);
  assert.equal(paid.fee, qIn * 0.003);
  assert.equal(paid.newY, y + qIn);
  assert.ok(Math.abs(paid.newX * (y + qIn * 0.997) - k(x, y)) < 1e-4);
  assert.ok(paid.newX * paid.newY > k(x, y));
  assert.ok(paid.out < free.out);
});

test("switching quote keeps the dollar value; switching mode seeds market cap", () => {
  const usdPool = withQuote(INITIAL_POOL, "USD");
  assert.equal(usdPool.quote, "USD");
  assert.equal(usdPool.y0, 15000);
  const back = withQuote(usdPool, "SOL");
  assert.equal(back.y0, 100);

  const mcap = withMode(INITIAL_POOL, "mcap");
  assert.equal(mcap.mode, "mcap");
  assert.equal(mcap.mcap, 30000);
  assert.equal(mcap.trades.length, 0);
});

const JAM = "NEWPCTezwtQ1DhUwq4UfF7Bu7eXvACC4zfVrdQ6fXkc";
const JAM_POOL = "7fsDTxovwGXhuVtpx1qjBTzw5ywJntznf6Y56gB8gL2v";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const jamPair: DexPair = {
  dexId: "meteora",
  url: "https://dexscreener.com/solana/7fsdtxovwgxhuvtpx1qjbtzw5ywjntznf6y56gb8gl2v",
  pairAddress: JAM_POOL,
  labels: ["DYN2"],
  baseToken: { address: JAM, name: "Just A Meme", symbol: "JAM" },
  quoteToken: { address: USDC, name: "USD Coin", symbol: "USDC" },
  priceNative: "0.001001",
  priceUsd: "0.001001",
  liquidity: { base: 4990.2191, quote: 5.0098, usd: 10 },
  fdv: 1001960,
  marketCap: 1001960,
};

const jamJup: JupiterToken[] = [{ id: JAM, totalSupply: 1_000_000_000, circSupply: 1_000_000_000, usdPrice: 0.001 }];

test("JAM's Meteora DYN2 pool fills the jar from reserves and supply", () => {
  const byMint = buildLivePool([jamPair], jamJup, JAM);
  const byPool = buildLivePool([jamPair], jamJup, JAM_POOL);
  assert.equal(byMint.ok, true);
  assert.equal(byPool.ok, true);
  if (!byMint.ok || !byPool.ok) return;
  assert.equal(byPool.pool.mint, byMint.pool.mint);
  const p = byMint.pool;
  assert.equal(p.symbol, "JAM");
  assert.equal(p.quoteSymbol, "USDC");
  assert.equal(p.tokensInPool, 4990.2191);
  assert.equal(p.quoteInPool, 5.0098);
  assert.equal(p.supply, 1_000_000_000);
  assert.equal(p.quoteUsd, 1);
  assert.equal(p.constantProduct, true);
  assert.ok(Math.abs(p.priceUsd - 0.001) < 0.0001);
  assert.ok(Math.abs(p.marketCapUsd - 1_000_000) < 20_000);

  const jar = freshPool({
    ...INITIAL_POOL,
    supply: p.supply,
    x0: p.tokensInPool,
    y0: p.quoteInPool,
    quoteSymbol: p.quoteSymbol,
    solUsd: p.quoteUsd,
  });
  const view = project(jar, 0);
  assert.equal(view.ok, true);
  assert.match(view.balY, /USDC/);
  assert.match(view.priceQuote, /USDC per token/);
  assert.match(view.mcap, /^\$1,00/);
});

test("a deeper pair wins, and CLMM or DLMM is not treated as x*y=k", () => {
  const thin: DexPair = { ...jamPair, pairAddress: "thin", liquidity: { base: 1, quote: 1, usd: 1 } };
  const deep: DexPair = { ...jamPair, pairAddress: "deep", liquidity: { base: 10, quote: 10, usd: 50 } };
  const picked = buildLivePool([thin, deep], jamJup, JAM);
  assert.equal(picked.ok && picked.pool.pool, "deep");

  assert.equal(isConstantProduct("meteora", ["DYN2"]), true);
  assert.equal(isConstantProduct("meteora", ["DLMM"]), false);
  assert.equal(isConstantProduct("raydium", ["CLMM"]), false);
  assert.equal(isConstantProduct("orca", []), false);

  const dlmm = buildLivePool([{ ...jamPair, dexId: "meteora", labels: ["DLMM"] }], jamJup, JAM);
  assert.equal(dlmm.ok && dlmm.pool.constantProduct, false);
});

test("missing supply falls back to fdv, and an empty book is no pool", () => {
  const fromFdv = buildLivePool([jamPair], [], JAM);
  assert.equal(fromFdv.ok, true);
  if (fromFdv.ok) assert.ok(Math.abs(fromFdv.pool.supply - 1_000_000_000) / 1e9 < 0.002);
  const none = buildLivePool([], [], JAM);
  assert.equal(none.ok, false);
  if (!none.ok) assert.equal(none.reason, "no-pool");
});

test("a buy explains itself with the real prices", () => {
  const r = buy(500_000, 100, 500 / 150, 0);
  const line = whatHappened({
    out: r.out,
    before: r.oldPrice,
    after: r.newPrice,
    qu: 150,
    move: (r.newPrice / r.oldPrice - 1) * 100,
  });
  assert.match(line, /You took [\d,.]+ tokens out of the jar/);
  assert.match(line, /\$0\.0300 became \$/);
  assert.match(line, /\+[\d.]+%/);
  assert.equal(line.includes("NaN"), false);
});

test("retries skip a real 404, and a busy upstream gets a plain message", () => {
  assert.equal(shouldRetryStatus(404), false);
  assert.equal(shouldRetryStatus(400), false);
  assert.equal(shouldRetryStatus(429), true);
  assert.equal(shouldRetryStatus(503), true);
  assert.match(helpfulUpstreamError([429]), /busy/);
  assert.match(helpfulUpstreamError(["timeout"]), /too long/);
  assert.match(helpfulUpstreamError(["error"]), /couldn't read that pool/i);
});

test("GeckoTerminal reserves become a pair the jar can load", () => {
  const pairs = pairsFromGecko({
    data: [
      {
        attributes: {
          address: JAM_POOL,
          name: "JAM / USDC",
          base_token_price_usd: "0.001004",
          quote_token_price_usd: "1",
          reserve_in_usd: "10",
          fdv_usd: "1004000",
        },
        relationships: {
          base_token: { data: { id: `solana_${JAM}` } },
          quote_token: { data: { id: `solana_${USDC}` } },
          dex: { data: { id: "meteora-damm-v2" } },
        },
      },
    ],
  });
  const built = buildLivePool(pairs, [], JAM);
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.pool.symbol, "JAM");
  assert.equal(built.pool.quoteSymbol, "USDC");
  assert.equal(built.pool.constantProduct, true);
  assert.ok(built.pool.tokensInPool > 1000);
  assert.ok(Math.abs(built.pool.priceUsd - 0.001) < 0.0002);
});
