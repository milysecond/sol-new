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
