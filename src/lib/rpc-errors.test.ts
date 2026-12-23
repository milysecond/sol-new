/**
 * Audit H-2 tests: RPC URL / API key redaction, /api/tx/send input + rate limit.
 * Run: npm run test:rpc-errors
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { sanitizeErrorMessage, redactRpcError } from "./redact-error";
import { parseTxSendBody, txSendRateRules, TX_SEND_MAX_B64 } from "./tx-send-input";
import { mainnetRpcCall, mainnetFailoverConnection, mainnetRpcEndpoints } from "./rpc-server";
import { POST as txSend } from "../app/api/tx/send/route";
// The runner aliases @/lib/rate-limit to this same stub (no DB in tests).
import { stub } from "../../scripts/stubs/rate-limit-stub";

const KEY = "0123abcd-4567-89ef-0123-456789abcdef";
const URLS = [
  `https://mainnet.helius-rpc.com/?api-key=${KEY}`,
  "https://viviyan-bkj12u-fast-mainnet.helius-rpc.com",
  "https://solana.publicnode.com/path?x=1",
  `https://rpc.example.com/v1/${KEY}`,
];
const LEAKY = (s: string) =>
  /https?:\/\//i.test(s) || s.includes(KEY) || /helius-rpc\.com|publicnode\.com/i.test(s) || /api-key=(?!\[redacted\])/i.test(s);

test("sanitizeErrorMessage strips URLs, api-key params, provider hosts", () => {
  for (const u of URLS) {
    const out = sanitizeErrorMessage(`failed to get info about account: request to ${u} failed, reason: socket hang up`);
    assert.ok(!LEAKY(out), out);
  }
  assert.ok(!LEAKY(sanitizeErrorMessage(`fetch failed (api-key=${KEY}) token=abc123 secret=zzz`)));
  assert.ok(!LEAKY(sanitizeErrorMessage("ECONNREFUSED viviyan-bkj12u-fast-mainnet.helius-rpc.com:443")));
  assert.ok(!sanitizeErrorMessage("Authorization: Bearer abc.def-ghi").includes("abc.def"));
  assert.ok(sanitizeErrorMessage("x".repeat(1000)).length <= 241);
});

test("redactRpcError keeps safe Solana messages, drops embedded URL/key", () => {
  assert.equal(redactRpcError(new Error("Blockhash not found")), "Blockhash not found");
  const sim = redactRpcError(
    new Error(`Transaction simulation failed: Simulation failed. Attempt to debit an account at ${URLS[0]}`),
  );
  assert.ok(sim.includes("Simulation failed") && !LEAKY(sim), sim);
  const web3 = redactRpcError(new Error(`403 Forbidden: {"jsonrpc":"2.0","error":"x"} from ${URLS[1]}?api-key=${KEY}`));
  assert.ok(!LEAKY(web3), web3);
  assert.equal(redactRpcError(URLS[0], "fallback"), "fallback");
  assert.equal(redactRpcError(undefined, "fallback"), "fallback");
  assert.equal(redactRpcError({ a: 1 }, "fb"), '{"a":1}');
});

test("mainnetRpcCall errors never contain the RPC URL", async () => {
  const realFetch = globalThis.fetch;
  const seen: string[] = [];
  try {
    for (const mode of ["http500", "throw"] as const) {
      globalThis.fetch = (async (url: unknown) => {
        seen.push(String(url));
        if (mode === "throw") throw new TypeError(`fetch failed ${String(url)}?api-key=${KEY}`);
        return new Response("nope", { status: 500 });
      }) as typeof fetch;
      await assert.rejects(
        () => mainnetRpcCall("getHealth", [], { timeoutMs: 500 }),
        (e: Error) => {
          assert.ok(!LEAKY(e.message), e.message);
          return true;
        },
      );
    }
    assert.ok(seen.length > 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("parseTxSendBody validates shape", () => {
  const ok = "A".repeat(100);
  assert.deepEqual(parseTxSendBody({ transaction: ok }), { b64: ok, skipPreflight: false });
  assert.deepEqual(parseTxSendBody({ transaction: ok, skipPreflight: true }), { b64: ok, skipPreflight: true });
  for (const bad of [null, [], "x", {}, { transaction: 5 }, { transaction: "short" }]) {
    assert.ok("error" in (parseTxSendBody(bad) as object), JSON.stringify(bad));
  }
  assert.ok("error" in parseTxSendBody({ transaction: "A".repeat(TX_SEND_MAX_B64 + 4) }));
  assert.ok("error" in parseTxSendBody({ transaction: "!".repeat(100) }));
  assert.ok("error" in parseTxSendBody({ transaction: "A".repeat(101) })); // not %4
  assert.ok("error" in parseTxSendBody({ transaction: ok, skipPreflight: "yes" }));
});

test("txSendRateRules has per-IP and global caps", () => {
  const r = txSendRateRules("1.2.3.4");
  assert.ok(r.some((x) => x.key.includes("1.2.3.4") && x.windowSec === 60 && x.limit === 30));
  assert.ok(r.some((x) => x.key === "tx-send:global"));
});

const post = (body: unknown, raw = false) =>
  txSend(
    new NextRequest("https://sol.new/api/tx/send", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "9.9.9.9" },
      body: raw ? (body as string) : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  stub.mode = "ok";
  stub.calls.length = 0;
});

test("POST /api/tx/send: bad payloads → 400 with clean error, no RPC call", async () => {
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched++;
    return new Response("{}");
  }) as typeof fetch;
  try {
    for (const [body, raw] of [
      ["not json", true],
      [{}, false],
      [{ transaction: "short" }, false],
      [{ transaction: "!".repeat(100) }, false],
      [{ transaction: "A".repeat(TX_SEND_MAX_B64 + 4) }, false],
    ] as const) {
      const res = await post(body, raw);
      assert.equal(res.status, 400);
      const j = (await res.json()) as { ok: boolean; error: string };
      assert.equal(j.ok, false);
      assert.ok(!LEAKY(j.error));
    }
    assert.equal(fetched, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("POST /api/tx/send: over rate limit → 429, no RPC call", async () => {
  stub.mode = "over";
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched++;
    return new Response("{}");
  }) as typeof fetch;
  try {
    const res = await post({ transaction: "A".repeat(100) });
    assert.equal(res.status, 429);
    assert.equal(fetched, 0);
    assert.ok(stub.calls[0]!.some((r) => r.key.includes("9.9.9.9")));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("POST /api/tx/send: RPC failure returns sanitized error", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    throw new Error(`Transaction simulation failed: Blockhash not found at ${String(url)}?api-key=${KEY}`);
  }) as typeof fetch;
  try {
    const res = await post({ transaction: "A".repeat(100) });
    const j = (await res.json()) as { ok: boolean; error: string };
    assert.equal(j.ok, false);
    assert.ok(res.status === 400 || res.status === 503);
    assert.ok(!LEAKY(j.error), j.error);
    assert.ok(!LEAKY(JSON.stringify(j)));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("POST /api/tx/send: rate-limit DB outage fails open without leaking", async () => {
  stub.mode = "throw";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ result: "5".repeat(64) }))) as typeof fetch;
  const origErr = console.error;
  const logged: string[] = [];
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
  try {
    const res = await post({ transaction: "A".repeat(100) });
    assert.equal(res.status, 200);
    assert.ok(logged.length > 0 && logged.every((l) => !/https?:\/\/|SECRET/.test(l)), logged.join("|"));
  } finally {
    console.error = origErr;
    globalThis.fetch = realFetch;
  }
});

test("mainnetFailoverConnection: 429 on primary + 403 on secondary falls over to a healthy endpoint", async () => {
  const realFetch = globalThis.fetch;
  const eps = mainnetRpcEndpoints();
  const seen: string[] = [];
  try {
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      seen.push(u);
      if (u === eps[0]) return new Response("max usage reached", { status: 429 });
      if (u === eps[1]) return new Response("Secure URLs are not available on your current plan", { status: 403 });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(String(init?.body)).id, result: { context: { slot: 1 }, value: 12345 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const bal = await mainnetFailoverConnection().getBalance(PublicKey.default, "confirmed");
    assert.equal(bal, 12345);
    assert.deepEqual(seen.slice(0, 3), eps.slice(0, 3));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("mainnetFailoverConnection: endpoint-level JSON-RPC quota error in a 200 body falls over", async () => {
  const realFetch = globalThis.fetch;
  const eps = mainnetRpcEndpoints();
  try {
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const body =
        String(url) === eps[0]
          ? { jsonrpc: "2.0", id: JSON.parse(String(init?.body)).id, error: { code: 429, message: "max usage reached" } }
          : { jsonrpc: "2.0", id: JSON.parse(String(init?.body)).id, result: { context: { slot: 1 }, value: 777 } };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    assert.equal(await mainnetFailoverConnection().getBalance(PublicKey.default, "confirmed"), 777);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("mainnetFailoverConnection: request-specific JSON-RPC error is returned, not retried elsewhere", async () => {
  const realFetch = globalThis.fetch;
  const seen: string[] = [];
  try {
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(String(init?.body)).id, error: { code: -32602, message: "Invalid param: WrongSize" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    await assert.rejects(() => mainnetFailoverConnection().getBalance(PublicKey.default, "confirmed"));
    assert.equal(seen.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("mainnetFailoverConnection: every endpoint failing rejects without leaking endpoint URLs", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response("max usage reached", { status: 429 })) as typeof fetch;
    await assert.rejects(
      () => mainnetFailoverConnection().getBalance(PublicKey.default, "confirmed"),
      (e: Error) => {
        assert.ok(!/helius-rpc\.com|publicnode\.com|aex402/i.test(e.message), e.message);
        return true;
      },
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});
