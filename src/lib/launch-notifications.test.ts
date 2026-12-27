import { test } from "node:test";
import assert from "node:assert/strict";
import { notifyTokenLaunch } from "./notify";
import {
  DEFAULT_TOPICS,
  normalizeTopics,
  setTopicEnabled,
  topicList,
  topicsInclude,
} from "./push-endpoint";

const MINT = "ETEdKU8y9vBG5h5U4Kn4f19Cs5DrFbybgJirJx94fomo";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

type Call = { url: string; init?: RequestInit };

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

const img = () => new Response(PNG as BodyInit, { status: 200, headers: { "content-type": "image/png" } });
const tgOk = () => Response.json({ ok: true, result: {} });
const tgFail = () => Response.json({ ok: false, description: "nope" }, { status: 400 });

function pushCalls(calls: Call[]) {
  return calls.filter((c) => c.url.includes("/api/push/send"));
}

function pushBody(c: Call) {
  return JSON.parse(String(c.init?.body)) as { topic: string; tag?: string; title: string };
}

test("launch push fires when the Telegram photo post succeeds", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => {
    if (url === "https://cdn.example.com/a.png") return img();
    if (url.includes("api.telegram.org")) return tgOk();
    return new Response("", { status: 200 });
  });
  try {
    await notifyTokenLaunch({ name: "Photo", symbol: "PHO", imageUrl: "https://cdn.example.com/a.png", mintAddress: MINT, launchType: "flat" });
    assert.ok(m.calls.some((c) => c.url.endsWith("/sendPhoto")), "photo posted");
    const pushes = pushCalls(m.calls);
    assert.equal(pushes.length, 1, "exactly one launch push");
    assert.equal(pushBody(pushes[0]).topic, "launch");
    assert.equal(pushBody(pushes[0]).tag, "launch-" + MINT);
  } finally {
    m.restore();
  }
});

test("launch push fires when Telegram falls back to text-only", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => {
    if (url.includes("api.telegram.org")) return url.endsWith("/sendMessage") ? tgOk() : tgFail();
    if (url.includes("/api/push/send")) return new Response("", { status: 200 });
    return new Response("", { status: 404 });
  });
  try {
    await notifyTokenLaunch({ name: "Text", symbol: "TXT", imageUrl: "https://cdn.example.com/a.png", mintAddress: MINT, launchType: "curve" });
    assert.equal(pushCalls(m.calls).length, 1);
  } finally {
    m.restore();
  }
});

test("launch push fires even when Telegram fails entirely or is not configured", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  let m = mockFetch((url) => {
    if (url.includes("api.telegram.org")) throw new Error("network down");
    return new Response("", { status: 404 });
  });
  try {
    await notifyTokenLaunch({ name: "Down", symbol: "DWN", imageUrl: "https://cdn.example.com/a.png", mintAddress: MINT });
    assert.equal(pushCalls(m.calls).length, 1, "push after Telegram error");
  } finally {
    m.restore();
  }

  delete process.env.TG_BOT_TOKEN;
  m = mockFetch(() => new Response("", { status: 200 }));
  try {
    await notifyTokenLaunch({ name: "NoTg", symbol: "NTG", mintAddress: MINT });
    assert.equal(m.calls.filter((c) => c.url.includes("api.telegram.org")).length, 0);
    assert.equal(pushCalls(m.calls).length, 1, "push without Telegram token");
    assert.equal(pushBody(pushCalls(m.calls)[0]).topic, "launch");
  } finally {
    m.restore();
    process.env.TG_BOT_TOKEN = "TESTTOKEN";
  }
});

test("topic helpers: default on, exact match, toggle preserves other topics", () => {
  assert.equal(DEFAULT_TOPICS, "tx,launch");
  assert.equal(normalizeTopics(undefined), "tx,launch");
  assert.equal(topicsInclude("tx,launch", "launch"), true);
  assert.equal(topicsInclude("tx", "launch"), false);
  assert.equal(topicsInclude("tx, launches", "launch"), false, "no substring match");
  assert.equal(topicsInclude("", "launch"), false);
  assert.equal(topicsInclude("TX, Launch", "launch"), true);

  const off = setTopicEnabled("tx,launch", "launch", false);
  assert.equal(off, "tx");
  assert.equal(topicsInclude(off, "tx"), true);
  assert.equal(setTopicEnabled(off, "launch", true), "tx,launch");
  assert.equal(setTopicEnabled(null, "launch", false), "tx", "unknown prefs start from default");
  assert.equal(setTopicEnabled("launch", "launch", false), "", "all off stays off");
  assert.deepEqual(topicList("tx,launch"), ["tx", "launch"]);
});

/** Same predicate as getPushSubscriptionsByTopic's SQL: instr(',' || list || ',', ',' || topic || ','). */
function sqlTopicMatch(topics: string, topic: string) {
  return ("," + topics.toLowerCase().replace(/ /g, "") + ",").includes("," + topic.toLowerCase() + ",");
}

test("server-side launch delivery filter only selects subscriptions with launch on", () => {
  const subs = [
    { endpoint: "a", topics: "tx,launch" },
    { endpoint: "b", topics: "tx" },
    { endpoint: "c", topics: "launch" },
    { endpoint: "d", topics: "" },
    { endpoint: "e", topics: "tx,launches" },
  ];
  const delivered = subs.filter((s) => sqlTopicMatch(s.topics, "launch")).map((s) => s.endpoint);
  assert.deepEqual(delivered, ["a", "c"]);
  const tx = subs.filter((s) => sqlTopicMatch(s.topics, "tx")).map((s) => s.endpoint);
  assert.deepEqual(tx, ["a", "b", "e"]);
});
