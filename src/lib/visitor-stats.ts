/**
 * Visitor counter helpers (pure — safe for server + client + tests).
 *
 * Unique visitors are deduplicated per UTC bucket:
 *   today      → "d:YYYY-MM-DD"
 *   this week  → "w:YYYY-Www" (ISO week, Monday–Sunday, UTC)
 *   this month → "m:YYYY-MM"
 *   total      → "all"
 * Backed by Turso visitor_seen / visitor_counts (see visitor-stats-db.ts).
 * Only a salted SHA-256 hash of the anonymous visitor id is stored.
 */

export type VisitorStats = {
  current: number;
  today: number;
  thisWeek: number;
  thisMonth: number;
  total: number;
};

export const VISITOR_TOTAL_BUCKET = "all";

const pad2 = (n: number) => String(n).padStart(2, "0");

/** UTC calendar day, e.g. "d:2026-12-20". */
export function dayBucket(now: number | Date = Date.now()): string {
  const d = new Date(now);
  return "d:" + d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
}

/** UTC calendar month, e.g. "m:2026-12". */
export function monthBucket(now: number | Date = Date.now()): string {
  const d = new Date(now);
  return "m:" + d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1);
}

/**
 * ISO-8601 week in UTC (Monday–Sunday), e.g. "w:2026-W51".
 * The ISO week-year is the year of that week's Thursday, so 2027-01-01 (Fri)
 * belongs to 2026-W53 and 2024-12-30 (Mon) belongs to 2025-W01.
 */
export function isoWeekBucket(now: number | Date = Date.now()): string {
  const d = new Date(now);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7; // Mon=1 … Sun=7
  t.setUTCDate(t.getUTCDate() + 4 - dow); // Thursday of this ISO week
  const isoYear = t.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.floor((t.getTime() - yearStart) / 86_400_000 / 7) + 1;
  return "w:" + isoYear + "-W" + pad2(week);
}

/** The four buckets a sighting at `now` belongs to: [day, week, month, all]. */
export function visitorBuckets(now: number | Date = Date.now()): [string, string, string, string] {
  return [dayBucket(now), isoWeekBucket(now), monthBucket(now), VISITOR_TOTAL_BUCKET];
}

const VISITOR_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export function isValidVisitorId(v: unknown): v is string {
  return typeof v === "string" && VISITOR_ID_RE.test(v);
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * Guarantee total >= thisMonth >= thisWeek >= today >= current so the popover
 * never shows contradictory numbers (cold starts, races, ISO weeks that span
 * two months, multiple tabs per visitor inflating `current`).
 */
export function clampVisitorStats(s: Partial<VisitorStats> | null | undefined): VisitorStats {
  const current = num(s?.current);
  const today = Math.max(num(s?.today), current);
  const thisWeek = Math.max(num(s?.thisWeek), today);
  const thisMonth = Math.max(num(s?.thisMonth), thisWeek);
  const total = Math.max(num(s?.total), thisMonth);
  return { current, today, thisWeek, thisMonth, total };
}

/** Thousands commas for displayed counts ≥ 1,000 (standing formatting rule). */
export function formatVisitorCount(n: number): string {
  return num(n).toLocaleString("en-US");
}

export const VISITOR_STAT_ROWS: { key: keyof VisitorStats; label: string }[] = [
  { key: "current", label: "Current" },
  { key: "today", label: "Today" },
  { key: "thisWeek", label: "This week" },
  { key: "thisMonth", label: "This month" },
  { key: "total", label: "Total" },
];
