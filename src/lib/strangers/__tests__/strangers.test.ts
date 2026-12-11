/**
 * /strangers matching + chat tests on a real local SQLite (libsql) file.
 * Run: npm run test:strangers
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import {
  INTEREST_FALLBACK_MS,
  MAX_MESSAGE_CHARS,
  PARTNER_STALE_MS,
  WAITING_STALE_MS,
  cleanMessage,
  join,
  leave,
  normalizeInterests,
  poll,
  purge,
  report,
  sendMessage,
  sendSignal,
  setTyping,
  StrangersError,
  type JoinResult,
} from "../core";

let db: Client;
let n = 0;
const T0 = 1_800_000_000_000;

beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "strangers-"));
  db = createClient({ url: `file:${path.join(dir, `t${n++}.db`)}` });
});

type Who = { sessionId: string; sessionToken: string };
async function newcomer(mode: "text" | "video" = "text", interests: string[] = [], now = T0): Promise<Who & { r: JoinResult }> {
  const r = await join(db, { mode, interests }, now);
  assert.ok(r.sessionToken);
  return { sessionId: r.sessionId, sessionToken: r.sessionToken!, r };
}
const auth = (w: Who) => ({ sessionId: w.sessionId, sessionToken: w.sessionToken });

async function rejects(p: Promise<unknown>, code: string) {
  await assert.rejects(p, (e: unknown) => e instanceof StrangersError && e.code === code);
}

test("two text strangers pair; first in line becomes role a", async () => {
  const a = await newcomer();
  assert.equal(a.r.state, "waiting");
  const b = await newcomer("text", [], T0 + 100);
  assert.equal(b.r.state, "matched");
  const pa = await poll(db, auth(a), T0 + 200);
  const pb = await poll(db, auth(b), T0 + 200);
  assert.equal(pa.state, "matched");
  assert.equal(pa.roomId, b.r.roomId);
  assert.equal(pa.role, "a");
  assert.equal(pb.role, "b");
  assert.equal(pa.onlineCount, 2);
});

test("shared interests are preferred over an older stranger without them", async () => {
  const plain = await newcomer("text", ["cats"], T0);
  const sol = await newcomer("text", ["solana", "dev"], T0 + 10);
  assert.equal(sol.r.state, "waiting"); // cats ≠ solana, nobody flexible yet
  const me = await newcomer("text", ["Solana", "#memecoins"], T0 + 20);
  assert.equal(me.r.state, "matched");
  assert.deepEqual(me.r.sharedInterests, ["solana"]);
  const ps = await poll(db, auth(sol), T0 + 30);
  assert.equal(ps.state, "matched");
  assert.deepEqual(ps.sharedInterests, ["solana"]);
  const pp = await poll(db, auth(plain), T0 + 30);
  assert.equal(pp.state, "waiting");
});

test("no overlap: falls back to any stranger after the fallback delay", async () => {
  const a = await newcomer("text", ["cats"], T0);
  const b = await newcomer("text", ["dogs"], T0 + 10);
  assert.equal(b.r.state, "waiting");
  assert.equal((await poll(db, auth(a), T0 + 1000)).state, "waiting");
  const later = T0 + 10 + INTEREST_FALLBACK_MS;
  const pb = await poll(db, auth(b), later);
  assert.equal(pb.state, "matched");
  assert.deepEqual(pb.sharedInterests, []);
  assert.equal((await poll(db, auth(a), later + 1)).state, "matched");
});

test("strangers with no interests match each other immediately", async () => {
  await newcomer("text", [], T0);
  const b = await newcomer("text", [], T0 + 1);
  assert.equal(b.r.state, "matched");
});

test("text and video queues are isolated", async () => {
  const t = await newcomer("text", [], T0);
  const v = await newcomer("video", [], T0 + 1);
  assert.equal(v.r.state, "waiting");
  const t2 = await newcomer("text", [], T0 + 2);
  assert.equal(t2.r.state, "matched");
  assert.equal((await poll(db, auth(t), T0 + 3)).roomId, t2.r.roomId);
  const v2 = await newcomer("video", [], T0 + 4);
  assert.equal(v2.r.state, "matched");
  const pv = await poll(db, auth(v), T0 + 5);
  assert.equal(pv.mode, "video");
  assert.equal(pv.roomId, v2.r.roomId);
});

test("concurrent joins never double-claim a partner", async () => {
  const waiting = await newcomer("text", [], T0);
  const racers = await Promise.all(Array.from({ length: 12 }, (_, i) => join(db, { mode: "text" }, T0 + 50 + i)));
  const matched = racers.filter((r) => r.state === "matched");
  // Everyone (13 people) pairs off into rooms of exactly 2; at most one waits.
  const all = [waiting.sessionId, ...racers.map((r) => r.sessionId)];
  for (const w of [waiting, ...racers.map((r) => ({ sessionId: r.sessionId, sessionToken: r.sessionToken! }))]) {
    await poll(db, auth(w), T0 + 500);
  }
  const rooms = await db.execute("SELECT id, user_a, user_b FROM strangers_rooms WHERE status = 'active'");
  const seen = new Set<string>();
  for (const r of rooms.rows) {
    const a = String(r.user_a);
    const b = String(r.user_b);
    assert.notEqual(a, b);
    assert.ok(!seen.has(a) && !seen.has(b), "a session is in two rooms");
    seen.add(a);
    seen.add(b);
    const sess = await db.execute({ sql: "SELECT room_id, status FROM strangers_sessions WHERE id IN (?, ?)", args: [a, b] });
    for (const s of sess.rows) {
      assert.equal(String(s.room_id), String(r.id));
      assert.equal(String(s.status), "matched");
    }
  }
  assert.ok(matched.length >= 1);
  assert.ok(all.length - seen.size <= 1, `too many left unmatched: ${all.length - seen.size}`);
});

test("messages flow both ways with afterId cursors; plain text, length-limited", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  const m1 = await sendMessage(db, { ...auth(a), body: "  gm <script>alert(1)</script>\u0000 " }, T0 + 2);
  assert.equal(m1.body, "gm <script>alert(1)</script>");
  await sendMessage(db, { ...auth(b), body: "gm ser" }, T0 + 3);
  const pb = await poll(db, auth(b), T0 + 4);
  assert.deepEqual(
    pb.messages.map((m) => [m.from, m.body]),
    [
      ["stranger", "gm <script>alert(1)</script>"],
      ["you", "gm ser"],
    ],
  );
  const after = pb.messages[pb.messages.length - 1]!.id;
  assert.equal((await poll(db, { ...auth(b), afterId: after }, T0 + 5)).messages.length, 0);
  await rejects(sendMessage(db, { ...auth(a), body: "x".repeat(MAX_MESSAGE_CHARS + 1) }, T0 + 6), "too_long");
  await rejects(sendMessage(db, { ...auth(a), body: "   " }, T0 + 6), "empty");
  assert.equal(cleanMessage("a\u202Eb"), "ab");
});

test("sessions can't be spoofed: wrong token is rejected", async () => {
  const a = await newcomer();
  await newcomer("text", [], T0 + 1);
  await rejects(poll(db, { sessionId: a.sessionId, sessionToken: "nope" }, T0 + 2), "session");
  await rejects(sendMessage(db, { sessionId: a.sessionId, sessionToken: "nope", body: "hi" }, T0 + 2), "session");
  // A join with a bad token creates a fresh session rather than hijacking.
  const j = await join(db, { sessionId: a.sessionId, sessionToken: "nope" }, T0 + 3);
  assert.notEqual(j.sessionId, a.sessionId);
});

test("typing indicator shows for the partner and clears on send", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  await setTyping(db, auth(a), T0 + 10);
  assert.equal((await poll(db, auth(b), T0 + 20)).strangerTyping, true);
  assert.equal((await poll(db, auth(a), T0 + 20)).strangerTyping, false);
  await sendMessage(db, { ...auth(a), body: "hey" }, T0 + 30);
  assert.equal((await poll(db, auth(b), T0 + 40)).strangerTyping, false);
  await setTyping(db, auth(a), T0 + 50);
  assert.equal((await poll(db, auth(b), T0 + 10_000)).strangerTyping, false); // expired
});

test("leave closes the room; the partner sees the stranger disconnect", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  await leave(db, auth(a), T0 + 2);
  const pb = await poll(db, auth(b), T0 + 3);
  assert.equal(pb.state, "ended");
  assert.equal(pb.endedBy, "stranger");
  const pa = await poll(db, auth(a), T0 + 3);
  assert.equal(pa.state, "ended");
  assert.equal(pa.endedBy, "you");
  await rejects(sendMessage(db, { ...auth(b), body: "hello?" }, T0 + 4), "no_room");
  // Leave is idempotent; leaving the queue works too.
  await leave(db, auth(a), T0 + 5);
  const c = await newcomer("video", [], T0 + 6);
  await leave(db, auth(c), T0 + 7);
  assert.equal((await poll(db, auth(c), T0 + 8)).state, "idle");
});

test("Next (re-join) closes the old room and re-queues", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  const again = await join(db, { ...auth(b), mode: "text" }, T0 + 2);
  assert.equal(again.sessionId, b.sessionId);
  assert.equal(again.sessionToken, undefined);
  // a is idle (room ended), so b waits.
  assert.equal(again.state, "waiting");
  assert.equal((await poll(db, auth(a), T0 + 3)).endedBy, "stranger");
});

test("report closes the room and the pair is never re-matched", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  await report(db, { ...auth(b), reason: "spam" }, T0 + 2);
  assert.equal((await poll(db, auth(a), T0 + 3)).endedBy, "stranger");
  assert.equal((await poll(db, auth(b), T0 + 3)).endedBy, "report");
  const rows = await db.execute("SELECT reporter_id, reported_id, reason FROM strangers_reports");
  assert.equal(rows.rows.length, 1);
  assert.equal(String(rows.rows[0]!.reported_id), a.sessionId);
  // Both re-queue: they must not be paired again, even after the fallback delay.
  await join(db, { ...auth(a) }, T0 + 10);
  const jb = await join(db, { ...auth(b) }, T0 + 11);
  assert.equal(jb.state, "waiting");
  assert.equal((await poll(db, auth(a), T0 + 10 + INTEREST_FALLBACK_MS * 2)).state, "waiting");
  // A third stranger can still match one of them.
  const c = await newcomer("text", [], T0 + 12);
  assert.equal(c.r.state, "matched");
});

test("stale waiting sessions expire and are never matched", async () => {
  const ghost = await newcomer("text", [], T0);
  const later = T0 + WAITING_STALE_MS + 1;
  const fresh = await newcomer("text", [], later);
  assert.equal(fresh.r.state, "waiting");
  await rejects(poll(db, auth(ghost), later + 1), "session");
});

test("a silent partner times out the room", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  await poll(db, auth(b), T0 + 2);
  const pb = await poll(db, auth(b), T0 + PARTNER_STALE_MS + 10);
  assert.equal(pb.state, "ended");
  assert.equal(pb.endedBy, "timeout");
  void a;
});

test("video signals relay only to the partner; text rooms refuse signals", async () => {
  const a = await newcomer("video");
  const b = await newcomer("video", [], T0 + 1);
  await sendSignal(db, { ...auth(a), kind: "offer", payload: { type: "offer", sdp: "v=0" } }, T0 + 2);
  await sendSignal(db, { ...auth(a), kind: "ice", payload: { candidate: "c1" } }, T0 + 3);
  const pb = await poll(db, auth(b), T0 + 4);
  assert.deepEqual(pb.signals.map((s) => s.kind), ["offer", "ice"]);
  assert.equal((await poll(db, auth(a), T0 + 4)).signals.length, 0);
  const last = pb.signals[1]!.id;
  assert.equal((await poll(db, { ...auth(b), afterSignalId: last }, T0 + 5)).signals.length, 0);
  await rejects(sendSignal(db, { ...auth(a), kind: "evil", payload: {} }, T0 + 6), "bad_signal");
  await rejects(sendSignal(db, { ...auth(a), kind: "ice", payload: "x".repeat(20_000) }, T0 + 6), "too_large");

  const t = await newcomer("text", [], T0 + 7);
  const t2 = await newcomer("text", [], T0 + 8);
  void t2;
  await rejects(sendSignal(db, { ...auth(t), kind: "offer", payload: {} }, T0 + 9), "not_video");
});

test("purge deletes chat content of long-closed rooms", async () => {
  const a = await newcomer();
  const b = await newcomer("text", [], T0 + 1);
  await sendMessage(db, { ...auth(a), body: "bye" }, T0 + 2);
  await leave(db, auth(b), T0 + 3);
  await purge(db, T0 + 10 * 60_000);
  const left = await db.execute("SELECT COUNT(*) AS n FROM strangers_messages");
  assert.equal(Number(left.rows[0]!.n), 0);
});

test("interests are normalized", () => {
  assert.deepEqual(normalizeInterests(["#Solana", "solana", " Dev ", "<b>x</b>", 5, ""]), ["solana", "dev", "bxb"]);
  assert.equal(normalizeInterests(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 8);
});
