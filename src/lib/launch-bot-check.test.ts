import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

type Row = Record<string, unknown>;
const used = new Set<string>();
const counters = new Map<string, number>();

// In-memory stand-in for Turso.
(globalThis as unknown as { __mockDb: unknown }).__mockDb = {
  async execute(q: string | { sql: string; args: unknown[] }) {
    const sql = typeof q === "string" ? q : q.sql;
    const args = typeof q === "string" ? [] : q.args;
    if (/CREATE TABLE/i.test(sql)) return { rows: [], rowsAffected: 0 };
    if (/INSERT INTO launch_pow_used/i.test(sql)) {
      const n = String(args[0]);
      if (used.has(n)) return { rows: [], rowsAffected: 0 };
      used.add(n);
      return { rows: [], rowsAffected: 1 };
    }
    if (/INSERT INTO rate_limits/i.test(sql)) {
      const k = String(args[0]);
      const c = (counters.get(k) ?? 0) + 1;
      counters.set(k, c);
      return { rows: [{ count: c }] as Row[], rowsAffected: 1 };
    }
    return { rows: [], rowsAffected: 0 };
  },
  async batch(stmts: unknown[]) {
    return Promise.all(stmts.map((s) => (globalThis as unknown as { __mockDb: { execute: (s: unknown) => Promise<unknown> } }).__mockDb.execute(s)));
  },
};

const OWNER = "HoSd15bEPtmtEv8SuNGQ3tsextsmqqCQzR6i3fzeXcHK";

let siteverify: Record<string, unknown> = {};
const origFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url.includes("siteverify")) return Response.json(siteverify);
  return origFetch(input as RequestInfo);
}) as typeof fetch;

async function mod() {
  return import("./launch-bot-check");
}

beforeEach(() => {
  process.env.TURNSTILE_SECRET = "test-secret";
  process.env.TURNSTILE_HOSTNAMES = "sol.new,www.sol.new";
  siteverify = { success: true, action: "curve_launch", hostname: "sol.new" };
});

async function status(res: Response | null) {
  if (!res) return { status: 200, body: {} as Record<string, unknown> };
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("sponsored build without a bot check is rejected", async () => {
  const { enforceSponsoredBotCheck } = await mod();
  const r = await status(await enforceSponsoredBotCheck({}, OWNER, "1.1.1.1"));
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "bot_check_required");
});

test("valid Turnstile token with correct action and hostname passes", async () => {
  const { enforceSponsoredBotCheck } = await mod();
  assert.equal(await enforceSponsoredBotCheck({ turnstileToken: "tok" }, OWNER, "1.1.1.1"), null);
});

test("failed, wrong-action, wrong-hostname and localhost tokens are rejected", async () => {
  const { enforceSponsoredBotCheck } = await mod();
  siteverify = { success: false, "error-codes": ["invalid-input-response"] };
  assert.equal((await status(await enforceSponsoredBotCheck({ turnstileToken: "x" }, OWNER, "1.1.1.1"))).status, 403);
  siteverify = { success: true, action: "login", hostname: "sol.new" };
  assert.equal((await status(await enforceSponsoredBotCheck({ turnstileToken: "x" }, OWNER, "1.1.1.1"))).status, 403);
  siteverify = { success: true, action: "curve_launch", hostname: "evil.example" };
  assert.equal((await status(await enforceSponsoredBotCheck({ turnstileToken: "x" }, OWNER, "1.1.1.1"))).status, 403);
  siteverify = { success: true, action: "curve_launch", hostname: "localhost" };
  assert.equal((await status(await enforceSponsoredBotCheck({ turnstileToken: "x" }, OWNER, "1.1.1.1"))).status, 403);
});

test("missing secret fails closed", async () => {
  const { enforceSponsoredBotCheck } = await mod();
  delete process.env.TURNSTILE_SECRET;
  const r = await status(await enforceSponsoredBotCheck({ turnstileToken: "tok" }, OWNER, "1.1.1.1"));
  assert.equal(r.status, 503);
});

function solve(challenge: string, bits: number) {
  for (let i = 0; ; i++) {
    const d = createHash("sha256").update(challenge + ":" + i).digest();
    let z = 0;
    outer: for (const b of d) {
      for (let k = 7; k >= 0; k--) {
        if ((b >> k) & 1) break outer;
        z++;
      }
    }
    if (z >= bits) return String(i);
  }
}

test("proof-of-work fallback: single use, wallet bound, 1 per IP per day", async () => {
  const m = await mod();
  const c1 = m.issuePowChallenge(OWNER);
  const pow1 = { challenge: c1.challenge, solution: solve(c1.challenge, c1.difficulty) };
  assert.equal(await m.enforceSponsoredBotCheck({ pow: pow1 }, OWNER, "10.0.0.1"), null);
  // replay rejected
  assert.equal((await status(await m.enforceSponsoredBotCheck({ pow: pow1 }, OWNER, "10.0.0.2"))).status, 403);
  // bound to wallet
  const c2 = m.issuePowChallenge(OWNER);
  const pow2 = { challenge: c2.challenge, solution: solve(c2.challenge, c2.difficulty) };
  assert.equal((await status(await m.enforceSponsoredBotCheck({ pow: pow2 }, OWNER.replace("H", "J"), "10.0.0.3"))).status, 403);
  // same IP again same day: exhausted
  const c3 = m.issuePowChallenge(OWNER);
  const pow3 = { challenge: c3.challenge, solution: solve(c3.challenge, c3.difficulty) };
  const r = await status(await m.enforceSponsoredBotCheck({ pow: pow3 }, OWNER, "10.0.0.1"));
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "bot_check_fallback_exhausted");
});

test("proof-of-work fallback: global cap of 5 per day", async () => {
  const m = await mod();
  let passed = 0;
  let exhausted = 0;
  for (let i = 0; i < 8; i++) {
    const c = m.issuePowChallenge(OWNER);
    const r = await status(await m.enforceSponsoredBotCheck({ pow: { challenge: c.challenge, solution: solve(c.challenge, c.difficulty) } }, OWNER, "10.1.0." + i));
    if (r.status === 200) passed++;
    if (r.status === 429) exhausted++;
  }
  // one already passed earlier in the previous test today
  assert.ok(passed >= 1 && passed <= 4, "passed=" + passed);
  assert.equal(passed + exhausted, 8);
});
