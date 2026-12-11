/** Test stub for @/lib/rate-limit: no DB. Drives hitRateLimits from tests. */
import type { RateRule } from "../../src/lib/rate-limit";

export const stub = {
  calls: [] as RateRule[][],
  mode: "ok" as "ok" | "over" | "throw",
};

export async function hitRateLimits(rules: RateRule[]): Promise<RateRule | null> {
  stub.calls.push(rules);
  if (stub.mode === "throw") throw new Error("db down https://example.turso.io/?authToken=SECRET");
  return stub.mode === "over" ? rules[0]! : null;
}

export function clientIpFrom(headers: Headers): string {
  return headers.get("cf-connecting-ip")?.trim() || "no-cf-ip";
}

export async function enforceRateLimits(
  rules: RateRule[],
  opts: { failClosed?: boolean; message?: string } = {},
): Promise<Response | null> {
  let over: RateRule | null = null;
  try {
    over = await hitRateLimits(rules);
  } catch {
    return opts.failClosed ? Response.json({ error: "Service busy. Try again shortly." }, { status: 503 }) : null;
  }
  return over ? Response.json({ error: opts.message ?? "Too many requests. Try again later." }, { status: 429 }) : null;
}

export function ipRule(headers: Headers, scope: string, limit: number, windowSec: number): RateRule {
  return { key: `${scope}:ip:${clientIpFrom(headers)}`, limit, windowSec };
}
