/** Vibed Terminal helpers. Run: npm run test:terminal */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesToB64, b64ToBytes, fromBaseUnits, safeAccent, toBaseUnits, tokensForTab, type TerminalToken } from "./vibed-terminal";

test("converts to base units without float error", () => {
  assert.equal(toBaseUnits("1.5", 5), "150000");
  assert.equal(toBaseUnits("0.000001", 6), "1");
  assert.equal(toBaseUnits("123456789.123456", 6), "123456789123456");
  assert.equal(toBaseUnits("1.1234567", 6), null);
  assert.equal(toBaseUnits("abc", 6), null);
  assert.equal(toBaseUnits("0", 6), "0");
});

test("reads base units", () => {
  assert.ok(Math.abs(fromBaseUnits("1772391", 6) - 1.772391) < 1e-9);
  assert.ok(Math.abs(fromBaseUnits("5", 6) - 0.000005) < 1e-12);
});

test("only accepts hex accents", () => {
  assert.equal(safeAccent("#7c3aed"), "#7c3aed");
  assert.equal(safeAccent("red;}"), "#a855f7");
  assert.equal(safeAccent(null), "#a855f7");
});

test("round-trips base64 bytes unchanged", () => {
  const b = new Uint8Array([0, 1, 2, 250, 255]);
  assert.deepEqual(Array.from(b64ToBytes(bytesToB64(b))), Array.from(b));
});

test("sorts tabs", () => {
  const t: TerminalToken[] = [
    { mint: "a", symbol: "A", trendingRank: 2, listedAt: "2026-12-01" },
    { mint: "b", symbol: "B", trendingRank: 1, listedAt: "2026-12-03" },
    { mint: "c", symbol: "C", stock: true, volume24h: 5, listedAt: "2026-12-04" },
  ];
  assert.deepEqual(tokensForTab(t, "trending").map((x) => x.mint), ["b", "a"]);
  assert.deepEqual(tokensForTab(t, "new").map((x) => x.mint), ["b", "a"]);
  assert.deepEqual(tokensForTab(t, "stocks").map((x) => x.mint), ["c"]);
});
