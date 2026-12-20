import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import {
  clampVisitorStats,
  dayBucket,
  isValidVisitorId,
  visitorBuckets,
  type VisitorStats,
} from "@/lib/visitor-stats";

/**
 * Turso persistence for unique-visitor counts.
 *  - visitor_seen:   one row per (bucket, hashed visitor) → dedupe via PRIMARY KEY.
 *  - visitor_counts: one row per bucket → O(1) reads forever.
 * No raw IPs, user agents or visitor ids are stored.
 */

export const VISITOR_SEEN_TABLE_SQL = `CREATE TABLE IF NOT EXISTS visitor_seen (
  bucket TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, visitor_hash)
)`;

export const VISITOR_COUNTS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS visitor_counts (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
)`;

/** Fires only when visitor_seen actually gained a row (INSERT OR IGNORE skips it on duplicates). */
export const VISITOR_SEEN_TRIGGER_SQL = `CREATE TRIGGER IF NOT EXISTS visitor_seen_count_ai
AFTER INSERT ON visitor_seen
BEGIN
  INSERT INTO visitor_counts (bucket, count) VALUES (NEW.bucket, 1)
  ON CONFLICT(bucket) DO UPDATE SET count = count + 1;
END`;

let tablesReady: Promise<void> | null = null;

export function ensureVisitorTables(): Promise<void> {
  tablesReady ??= db
    .batch([VISITOR_SEEN_TABLE_SQL, VISITOR_COUNTS_TABLE_SQL, VISITOR_SEEN_TRIGGER_SQL], "write")
    .then(() => undefined)
    .catch((e) => {
      tablesReady = null;
      throw e;
    });
  return tablesReady;
}

/** Non-reversible id; namespaced so it differs from presence public ids. */
export function visitorHash(id: string): string {
  return createHash("sha256").update("visitor|" + id).digest("hex").slice(0, 32);
}

/**
 * Fallback identity when the client sends no persistent visitor id:
 * daily SHA-256 of IP + UA (rotates every UTC day, never stored raw).
 */
export function fallbackVisitorId(headers: Headers, now = Date.now()): string {
  const ip =
    headers.get("cf-connecting-ip") ||
    headers.get("x-real-ip") ||
    (headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "unknown";
  const ua = headers.get("user-agent") || "";
  return "fb-" + createHash("sha256").update("visitor-fb|" + dayBucket(now) + "|" + ip + "|" + ua).digest("hex").slice(0, 40);
}

export function resolveVisitorId(candidate: unknown, headers: Headers, now = Date.now()): string {
  return isValidVisitorId(candidate) ? candidate : fallbackVisitorId(headers, now);
}

/**
 * Record one sighting: one `INSERT OR IGNORE` per bucket (day, week, month, all)
 * in a single write batch. The AFTER INSERT trigger bumps visitor_counts only
 * for rows that were actually new, so repeats never double count.
 */
export async function recordVisitor(visitorId: string, now = Date.now()): Promise<void> {
  await ensureVisitorTables();
  const hash = visitorHash(visitorId);
  await db.batch(
    visitorBuckets(now).map((bucket) => ({
      sql: "INSERT OR IGNORE INTO visitor_seen (bucket, visitor_hash, created_at) VALUES (?, ?, ?)",
      args: [bucket, hash, now] as (string | number)[],
    })),
    "write",
  );
}

/** Read the four bucket counts (O(1): at most 4 PK lookups) and clamp. */
export async function readVisitorStats(current: number, now = Date.now()): Promise<VisitorStats> {
  await ensureVisitorTables();
  const buckets = visitorBuckets(now);
  const res = await db.execute({
    sql: "SELECT bucket, count FROM visitor_counts WHERE bucket IN (?, ?, ?, ?)",
    args: [...buckets],
  });
  const byBucket = new Map<string, number>();
  for (const r of res.rows) byBucket.set(String(r.bucket), Number(r.count ?? 0));
  return clampVisitorStats({
    current,
    today: byBucket.get(buckets[0]) ?? 0,
    thisWeek: byBucket.get(buckets[1]) ?? 0,
    thisMonth: byBucket.get(buckets[2]) ?? 0,
    total: byBucket.get(buckets[3]) ?? 0,
  });
}

/**
 * Heartbeat stats: record the sighting unless this isolate already recorded
 * this visitor for the current UTC day, then read the counts. Never throws —
 * if Turso stats fail, returns null and presence keeps working.
 */
export async function visitorStatsForHeartbeat(
  visitorId: string,
  current: number,
  now = Date.now(),
): Promise<VisitorStats | null> {
  try {
    if (!wasRecordedToday(visitorId, now)) {
      await recordVisitor(visitorId, now);
      markRecordedToday(visitorId, now);
    }
    return await readVisitorStats(current, now);
  } catch {
    return null;
  }
}

export async function visitorStatsForRead(current: number, now = Date.now()): Promise<VisitorStats | null> {
  try {
    return await readVisitorStats(current, now);
  } catch {
    return null;
  }
}

// Per-isolate memory of visitors already recorded for the current UTC day, so
// repeat heartbeats (every 15s) skip the write transaction entirely.
const recordedToday = new Map<string, string>();
const RECORDED_CAP = 5_000;

export function wasRecordedToday(visitorId: string, now = Date.now()): boolean {
  return recordedToday.get(visitorHash(visitorId)) === dayBucket(now);
}

export function markRecordedToday(visitorId: string, now = Date.now()): void {
  const day = dayBucket(now);
  if (recordedToday.size >= RECORDED_CAP) {
    for (const [k, v] of recordedToday) if (v !== day) recordedToday.delete(k);
    if (recordedToday.size >= RECORDED_CAP) recordedToday.clear();
  }
  recordedToday.set(visitorHash(visitorId), day);
}

/** Test helper. */
export function resetRecordedToday(): void {
  recordedToday.clear();
}
