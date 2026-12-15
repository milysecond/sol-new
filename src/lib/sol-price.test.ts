import assert from "node:assert/strict";
import test from "node:test";
import { formatSolUsd } from "./sol-price";

test("formats USD with 2 decimals and thousands separators", () => {
  assert.equal(formatSolUsd(1.234, 198.62), "$245.10");
  assert.equal(formatSolUsd(10, 198.623), "$1,986.23");
  assert.equal(formatSolUsd(0, 200), "$0.00");
});

test("tiny non-zero values show <$0.01", () => {
  assert.equal(formatSolUsd(0.00001, 200), "<$0.01");
  assert.equal(formatSolUsd(0.0000499, 200), "<$0.01");
  assert.equal(formatSolUsd(0.00005, 200), "$0.01");
});

test("unknown price or amount shows the placeholder, never throws", () => {
  assert.equal(formatSolUsd(1.5, null), "$—");
  assert.equal(formatSolUsd(1.5, undefined), "$—");
  assert.equal(formatSolUsd(null, 200), "$—");
  assert.equal(formatSolUsd(Number.NaN, 200), "$—");
  assert.equal(formatSolUsd(1, 0), "$—");
});

test("privacy hides the USD value", () => {
  assert.equal(formatSolUsd(1.5, 200, true), "$••••");
  assert.equal(formatSolUsd(1.5, null, true), "$••••");
});
