/**
 * Daily free-launch quota (24 per UTC day, Curve only; Flat is always self-funded) — Turso-backed
 * reservation tests against a local libsql file DB (offline).
 */
process.env.TURSO_URL = "file:/tmp/snpm124-quota-test.db";
process.env.TURSO_AUTH_TOKEN = "local";

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import type { Connection } from "@solana/web3.js";
import { db } from "./db";
import { reserveMint, countSponsoredFreeToday, releaseMint } from "./create-token/limits";
import { FREE_DAILY_LIMIT, freeDailyQuota, utcDayStartSec } from "./self-funded-launch";

const conn = {} as Connection; // resolvePending is a no-op while no stale pending rows exist
let n = 0;
const reserve = (kind: "create" | "curve", selfFunded = false) => {
  n++;
  return reserveMint({ wallet: "wallet-" + n, ip: "ip-" + Math.floor(n / 3) + "-" + kind, conn, kind, selfFunded });
};

before(async () => {
  rmSync("/tmp/snpm124-quota-test.db", { force: true });
});

test("0..23 sponsored launches today are free; the 25th falls back to self-funded", async () => {
  for (let i = 1; i <= FREE_DAILY_LIMIT; i++) {
    const r = await reserve("curve");
    assert.equal(r.dailyLimitReached, false, "launch " + i + " should be sponsored");
    const used = await countSponsoredFreeToday();
    assert.equal(used, i);
    assert.equal(freeDailyQuota(used).freeRemainingToday, 24 - i);
  }
  assert.equal(freeDailyQuota(await countSponsoredFreeToday()).freeRemainingToday, 0);
  const over = await reserve("curve");
  assert.equal(over.dailyLimitReached, true, "25th launch -> daily limit -> self-funded");
  const row = await db.execute({ sql: "SELECT self_funded FROM curve_launches WHERE id = ?", args: [over.id] });
  assert.equal(Number(row.rows[0]!.self_funded), 1, "over-quota reservation recorded as self_funded = 1");
  assert.equal(await countSponsoredFreeToday(), 24, "over-quota launch does not consume the free quota");
});

test("Flat is never sponsored: Flat builds are recorded self-funded and never consume the Curve quota", async () => {
  const before = await countSponsoredFreeToday();
  for (let i = 0; i < 3; i++) {
    const r = await reserve("create");
    assert.equal(r.dailyLimitReached, false);
    const row = await db.execute({ sql: "SELECT self_funded FROM create_mints WHERE id = ?", args: [r.id] });
    assert.equal(Number(row.rows[0]!.self_funded), 1, "Flat reservation recorded as self_funded = 1");
  }
  assert.equal(await countSponsoredFreeToday(), before, "Flat launches do not consume the 24/day Curve quota");
});

test("self_funded = 1 launches do not consume the 24/day free quota", async () => {
  const before = await countSponsoredFreeToday();
  for (let i = 0; i < 5; i++) {
    const r = await reserve("curve", true);
    assert.equal(r.dailyLimitReached, false);
  }
  assert.equal(await countSponsoredFreeToday(), before);
});

test("released reservations and yesterday's launches free the quota; reset at next 00:00 UTC", async () => {
  const r = await reserve("curve", true);
  await releaseMint(r.id, "curve");
  // Move all sponsored rows to yesterday (before 00:00 UTC today).
  const yesterday = utcDayStartSec() - 3600;
  await db.execute({ sql: "UPDATE curve_launches SET created_at = ?", args: [yesterday] });
  await db.execute({ sql: "UPDATE create_mints SET created_at = ?", args: [yesterday] });
  assert.equal(await countSponsoredFreeToday(), 0);
  const again = await reserve("curve");
  assert.equal(again.dailyLimitReached, false, "new UTC day -> free launches available again");
  assert.equal(freeDailyQuota(await countSponsoredFreeToday()).freeRemainingToday, 23);
});
