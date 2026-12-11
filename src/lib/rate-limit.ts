/**
 * Durable fixed-window rate limits backed by Turso (the only shared store the
 * Worker has bound today — no KV / D1 / Durable Object / ratelimit binding).
 * In-memory Maps don't work on Workers: every isolate has its own copy.
 *
 * Keys are SHA-256 hashed so raw IPs never land in the DB.
 */
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { clientIpFrom } from "@/lib/client-ip";

export type RateRule = {
  /** Logical bucket, e.g. "sponsor:ip:1.2.3.4" */
  key: string;
  limit: number;
  windowSec: number;
};

let tableReady: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  tableReady ??= db
    .execute(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        bucket TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (bucket, window_start)
      )`,
    )
    .then(() => undefined)
    .catch((e) => {
      tableReady = null;
      throw e;
    });
  return tableReady;
}

function bucketId(rule: RateRule): string {
  return createHash("sha256").update(`${rule.key}|${rule.windowSec}`).digest("hex").slice(0, 40);
}

/**
 * Count one hit against every rule. Returns the first rule that is over its
 * limit, or null when all pass. Throws if the DB is unreachable — callers that
 * guard money MUST treat that as "deny" (fail closed).
 */
export async function hitRateLimits(rules: RateRule[], nowMs = Date.now()): Promise<RateRule | null> {
  if (!rules.length) return null;
  await ensureTable();
  const stmts = rules.map((r) => {
    const windowStart = Math.floor(nowMs / 1000 / r.windowSec) * r.windowSec;
    return {
      sql: `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
            ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1
            RETURNING count`,
      args: [bucketId(r), windowStart],
    };
  });
  const results = await db.batch(stmts, "write");
  let over: RateRule | null = null;
  results.forEach((res, i) => {
    const count = Number(res.rows[0]?.count ?? 0);
    if (!over && count > rules[i]!.limit) over = rules[i]!;
  });
  // Opportunistic cleanup of stale windows (~1% of calls).
  if (Math.random() < 0.01) {
    const cutoff = Math.floor(nowMs / 1000) - 3 * 86_400;
    void db
      .execute({ sql: "DELETE FROM rate_limits WHERE window_start < ?", args: [cutoff] })
      .catch(() => {});
  }
  return over;
}

export { clientIpFrom, normalizeIpForRateLimit } from "@/lib/client-ip";

/**
 * Route helper: count one hit against `rules` and return a 429 response when
 * any is over its limit (null = allowed). On a rate-limit store error it fails
 * open by default (UX routes) or closed with a 503 when `failClosed` is set
 * (anything that spends money, signs, or sends email).
 */
export async function enforceRateLimits(
  rules: RateRule[],
  opts: { failClosed?: boolean; message?: string } = {},
): Promise<Response | null> {
  let over: RateRule | null = null;
  try {
    over = await hitRateLimits(rules);
  } catch (e) {
    console.warn("[rate-limit] store error", e instanceof Error ? e.name : "error");
    if (opts.failClosed) {
      return Response.json({ error: "Service busy. Try again shortly." }, { status: 503 });
    }
    return null;
  }
  if (!over) return null;
  return Response.json(
    { error: opts.message ?? "Too many requests. Try again later." },
    { status: 429, headers: { "Retry-After": String(Math.min(over.windowSec, 3600)) } },
  );
}

/** Shorthand: one per-IP bucket for `scope`. */
export function ipRule(headers: Headers, scope: string, limit: number, windowSec: number): RateRule {
  return { key: `${scope}:ip:${clientIpFrom(headers)}`, limit, windowSec };
}
