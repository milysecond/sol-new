process.env.TURSO_URL = "file:/tmp/visitor-stats-test-" + process.pid + ".db";
delete process.env.TURSO_AUTH_TOKEN;

import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import {
  clampVisitorStats,
  dayBucket,
  formatVisitorCount,
  isoWeekBucket,
  isValidVisitorId,
  monthBucket,
  visitorBuckets,
} from "./visitor-stats";

const utc = (s: string) => Date.parse(s);

test("UTC day / month buckets", () => {
  assert.equal(dayBucket(utc("2026-12-20T21:02:00Z")), "d:2026-12-20");
  assert.equal(dayBucket(utc("2026-12-20T23:59:59Z")), "d:2026-12-20");
  assert.equal(dayBucket(utc("2026-12-21T00:00:00Z")), "d:2026-12-21");
  // Melbourne local midnight is still the previous UTC day.
  assert.equal(dayBucket(utc("2026-12-20T13:30:00+11:00")), "d:2026-12-20");
  assert.equal(monthBucket(utc("2026-01-05T00:00:00Z")), "m:2026-01");
  assert.equal(monthBucket(utc("2026-12-31T23:59:59Z")), "m:2026-12");
});

test("ISO week buckets across year boundaries", () => {
  assert.equal(isoWeekBucket(utc("2026-12-20T12:00:00Z")), "w:2026-W51"); // Sunday
  assert.equal(isoWeekBucket(utc("2026-12-21T00:00:00Z")), "w:2026-W52"); // Monday
  assert.equal(isoWeekBucket(utc("2026-01-01T00:00:00Z")), "w:2026-W01");
  assert.equal(isoWeekBucket(utc("2027-01-01T00:00:00Z")), "w:2026-W53"); // Friday
  assert.equal(isoWeekBucket(utc("2027-01-03T23:59:59Z")), "w:2026-W53"); // Sunday
  assert.equal(isoWeekBucket(utc("2027-01-04T00:00:00Z")), "w:2027-W01"); // Monday
  assert.equal(isoWeekBucket(utc("2024-12-30T00:00:00Z")), "w:2025-W01"); // Monday
  assert.equal(isoWeekBucket(utc("2024-12-29T00:00:00Z")), "w:2024-W52"); // Sunday
  assert.equal(isoWeekBucket(utc("2021-01-03T00:00:00Z")), "w:2020-W53");
  assert.deepEqual(visitorBuckets(utc("2027-01-01T10:00:00Z")), [
    "d:2027-01-01",
    "w:2026-W53",
    "m:2027-01",
    "all",
  ]);
});

test("visitor id validation", () => {
  assert.equal(isValidVisitorId("0b8f3c2e-1111-4222-8333-abcdefabcdef"), true);
  assert.equal(isValidVisitorId("short"), false);
  assert.equal(isValidVisitorId("bad id with spaces"), false);
  assert.equal(isValidVisitorId("<script>alert(1)</script>"), false);
  assert.equal(isValidVisitorId(undefined), false);
  assert.equal(isValidVisitorId(12345678), false);
});

test("monotonic clamping total >= month >= week >= today >= current", () => {
  assert.deepEqual(clampVisitorStats({ current: 3, today: 10, thisWeek: 40, thisMonth: 100, total: 900 }), {
    current: 3, today: 10, thisWeek: 40, thisMonth: 100, total: 900,
  });
  // current can exceed today (multiple tabs per visitor)
  assert.deepEqual(clampVisitorStats({ current: 5, today: 2, thisWeek: 2, thisMonth: 2, total: 2 }), {
    current: 5, today: 5, thisWeek: 5, thisMonth: 5, total: 5,
  });
  // ISO week spanning two months: week count can exceed month count
  assert.deepEqual(clampVisitorStats({ current: 1, today: 4, thisWeek: 30, thisMonth: 12, total: 50 }), {
    current: 1, today: 4, thisWeek: 30, thisMonth: 30, total: 50,
  });
  assert.deepEqual(clampVisitorStats({}), { current: 0, today: 0, thisWeek: 0, thisMonth: 0, total: 0 });
  assert.deepEqual(clampVisitorStats(null), { current: 0, today: 0, thisWeek: 0, thisMonth: 0, total: 0 });
  assert.deepEqual(clampVisitorStats({ current: -2, today: NaN, total: 7 }), {
    current: 0, today: 0, thisWeek: 0, thisMonth: 0, total: 7,
  });
});

test("thousands commas", () => {
  assert.equal(formatVisitorCount(0), "0");
  assert.equal(formatVisitorCount(999), "999");
  assert.equal(formatVisitorCount(1000), "1,000");
  assert.equal(formatVisitorCount(1234567), "1,234,567");
});

test("db: dedupe, new day/week/month rollover, persistence", async () => {
  const vdb = await import("./visitor-stats-db");
  const { db } = await import("./db");
  const A = "visitor-aaaa-0001";
  const B = "visitor-bbbb-0002";
  const C = "visitor-cccc-0003";

  const d1 = utc("2026-12-18T01:00:00Z"); // Fri, W51
  await vdb.recordVisitor(A, d1);
  await vdb.recordVisitor(A, d1 + 15_000); // same visitor again same day
  await vdb.recordVisitor(A, d1 + 3_600_000);
  let s = await vdb.readVisitorStats(1, d1);
  assert.deepEqual(s, { current: 1, today: 1, thisWeek: 1, thisMonth: 1, total: 1 });

  await vdb.recordVisitor(B, d1 + 60_000);
  s = await vdb.readVisitorStats(2, d1);
  assert.deepEqual(s, { current: 2, today: 2, thisWeek: 2, thisMonth: 2, total: 2 });

  // Next UTC day, same ISO week + month: A counts for today again, not for week/month/total.
  const d2 = utc("2026-12-19T05:00:00Z"); // Sat, same ISO week W51
  await vdb.recordVisitor(A, d2);
  await vdb.recordVisitor(A, d2 + 15_000);
  s = await vdb.readVisitorStats(1, d2);
  assert.deepEqual(s, { current: 1, today: 1, thisWeek: 2, thisMonth: 2, total: 2 });

  // Next ISO week, same month: new visitor C.
  const d3 = utc("2026-12-28T05:00:00Z"); // Mon, W53
  s = await vdb.readVisitorStats(0, d3);
  assert.deepEqual(s, { current: 0, today: 0, thisWeek: 0, thisMonth: 2, total: 2 });
  await vdb.recordVisitor(C, d3);
  await vdb.recordVisitor(A, d3);
  s = await vdb.readVisitorStats(2, d3);
  assert.deepEqual(s, { current: 2, today: 2, thisWeek: 2, thisMonth: 3, total: 3 });

  // New month + new ISO year boundary: 2027-01-01 is still ISO week 2026-W53.
  const d4 = utc("2027-01-01T05:00:00Z");
  await vdb.recordVisitor(A, d4);
  s = await vdb.readVisitorStats(1, d4);
  // Raw January count is 1, but the clamp lifts thisMonth to thisWeek (2) since W53 spans Dec/Jan.
  assert.deepEqual(s, { current: 1, today: 1, thisWeek: 2, thisMonth: 2, total: 3 });

  // Stored rows are hashed, never raw ids.
  const rows = await db.execute("SELECT visitor_hash FROM visitor_seen");
  assert.ok(rows.rows.length > 0);
  for (const r of rows.rows) {
    const h = String(r.visitor_hash);
    assert.match(h, /^[0-9a-f]{32}$/);
    assert.ok(!h.includes("visitor"));
  }
  const seen = await db.execute({ sql: "SELECT COUNT(*) AS n FROM visitor_seen WHERE bucket = 'all'", args: [] });
  assert.equal(Number(seen.rows[0].n), 3);
});

test("db: concurrent heartbeats from the same visitor count once", async () => {
  const vdb = await import("./visitor-stats-db");
  const D = "visitor-dddd-0004";
  const t = utc("2027-03-10T05:00:00Z");
  const before = await vdb.readVisitorStats(0, t);
  await Promise.all(Array.from({ length: 8 }, () => vdb.recordVisitor(D, t)));
  const after = await vdb.readVisitorStats(0, t);
  assert.equal(after.total, before.total + 1);
  assert.equal(after.today, before.today + 1);
});

test("db: per-isolate memo skips repeat writes within the same UTC day", async () => {
  const vdb = await import("./visitor-stats-db");
  vdb.resetRecordedToday();
  const t = utc("2027-03-11T05:00:00Z");
  assert.equal(vdb.wasRecordedToday("visitor-eeee-0005", t), false);
  vdb.markRecordedToday("visitor-eeee-0005", t);
  assert.equal(vdb.wasRecordedToday("visitor-eeee-0005", t + 60_000), true);
  assert.equal(vdb.wasRecordedToday("visitor-eeee-0005", t + 86_400_000), false);
});

test("fallback visitor id is a daily hash, no raw IP", async () => {
  const vdb = await import("./visitor-stats-db");
  const h = new Headers({ "cf-connecting-ip": "203.0.113.9", "user-agent": "TestUA/1.0" });
  const t = utc("2027-03-11T05:00:00Z");
  const id = vdb.fallbackVisitorId(h, t);
  assert.equal(isValidVisitorId(id), true);
  assert.ok(!id.includes("203"));
  assert.equal(vdb.fallbackVisitorId(h, t + 1000), id);
  assert.notEqual(vdb.fallbackVisitorId(h, t + 86_400_000), id);
  assert.equal(vdb.resolveVisitorId("visitor-ffff-0006", h, t), "visitor-ffff-0006");
  assert.equal(vdb.resolveVisitorId("bad!", h, t), id);
  assert.equal(vdb.resolveVisitorId(undefined, h, t), id);
});

test.after(() => {
  rmSync(process.env.TURSO_URL!.slice("file:".length), { force: true });
});
