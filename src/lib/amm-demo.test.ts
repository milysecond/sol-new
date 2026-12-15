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
  withMode,
  withQuote,
} from "./amm-demo";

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
