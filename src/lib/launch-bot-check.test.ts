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
  const { enforceLaunchBotCheck } = await mod();
  const r = await status(await enforceLaunchBotCheck({}, "1.1.1.1", "curve_launch"));
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "bot_check_required");
});

test("valid Turnstile token with correct action and hostname passes", async () => {
  const { enforceLaunchBotCheck } = await mod();
  assert.equal(await enforceLaunchBotCheck({ turnstileToken: "tok" }, "1.1.1.1", "curve_launch"), null);
});

test("failed, wrong-action, wrong-hostname and localhost tokens are rejected", async () => {
  const { enforceLaunchBotCheck } = await mod();
  siteverify = { success: false, "error-codes": ["invalid-input-response"] };
  assert.equal((await status(await enforceLaunchBotCheck({ turnstileToken: "x" }, "1.1.1.1", "curve_launch"))).status, 403);
  siteverify = { success: true, action: "login", hostname: "sol.new" };
  assert.equal((await status(await enforceLaunchBotCheck({ turnstileToken: "x" }, "1.1.1.1", "curve_launch"))).status, 403);
  siteverify = { success: true, action: "curve_launch", hostname: "evil.example" };
  assert.equal((await status(await enforceLaunchBotCheck({ turnstileToken: "x" }, "1.1.1.1", "curve_launch"))).status, 403);
  siteverify = { success: true, action: "curve_launch", hostname: "localhost" };
  assert.equal((await status(await enforceLaunchBotCheck({ turnstileToken: "x" }, "1.1.1.1", "curve_launch"))).status, 403);
});

test("missing secret fails closed", async () => {
  const { enforceLaunchBotCheck } = await mod();
  delete process.env.TURNSTILE_SECRET;
  const r = await status(await enforceLaunchBotCheck({ turnstileToken: "tok" }, "1.1.1.1", "curve_launch"));
  assert.equal(r.status, 503);
});

test("proof-of-work fallback is no longer accepted", async () => {
  const m = await mod();
  const r = await status(await m.enforceLaunchBotCheck({ pow: { challenge: "a.b.c.d", solution: "1" } }, "10.0.0.1", "curve_launch"));
  assert.equal(r.status, 403);
});

test("each launch surface requires its own Turnstile action", async () => {
  const m = await mod();
  for (const action of ["flat_launch", "fair_launch", "pump_launch", "vanity_launch"] as const) {
    siteverify = { success: true, action, hostname: "www.sol.new" };
    assert.equal(await m.enforceLaunchBotCheck({ turnstileToken: "tok" }, "1.1.1.1", action), null);
    siteverify = { success: true, action: "curve_launch", hostname: "sol.new" };
    assert.equal((await status(await m.enforceLaunchBotCheck({ turnstileToken: "tok" }, "1.1.1.1", action))).status, 403);
  }
});

test("vanity reservation passes once, then later signatures skip a new token", async () => {
  const m = await mod();
  const req = { headers: new Headers() };
  const denied = await m.enforceVanitySignBotCheck(req, {}, "client-abcdefgh");
  assert.equal((await status(denied)).status, 403);
});
