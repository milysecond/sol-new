/** Vibed card rules + webhook signature. Run: npm run test:vibed */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  hmacSha256Hex,
  normalizePhone,
  parseUsd,
  signCardSession,
  timingSafeEqualStr,
  toCardView,
  topupMinimum,
  validateTopupAmount,
  verifyCardSession,
  verifyVibedSignature,
  vibedErrorMessage,
} from "./vibed";

const SECRET = "whsec_test_not_real";
const body = JSON.stringify({ id: "evt_1", type: "card.issued", data: { card_id: "pp_1", client_ref: "Wallet111" } });
const goodSig = createHmac("sha256", SECRET).update(body).digest("hex");

test("hmac matches node crypto", async () => {
  assert.equal(await hmacSha256Hex(SECRET, body), goodSig);
});

test("signature: valid hex HMAC of the raw body passes", async () => {
  assert.equal(await verifyVibedSignature(body, goodSig, SECRET), true);
  assert.equal(await verifyVibedSignature(new TextEncoder().encode(body), goodSig.toUpperCase(), SECRET), true);
});

test("signature: tampered body, wrong secret, junk and missing all fail", async () => {
  assert.equal(await verifyVibedSignature(body + " ", goodSig, SECRET), false);
  assert.equal(await verifyVibedSignature(body, goodSig, "other"), false);
  assert.equal(await verifyVibedSignature(body, "deadbeef", SECRET), false);
  assert.equal(await verifyVibedSignature(body, null, SECRET), false);
  assert.equal(await verifyVibedSignature(body, goodSig, undefined), false);
  const flipped = (goodSig[0] === "a" ? "b" : "a") + goodSig.slice(1);
  assert.equal(await verifyVibedSignature(body, flipped, SECRET), false);
});

test("constant-time compare", () => {
  assert.equal(timingSafeEqualStr("abc", "abc"), true);
  assert.equal(timingSafeEqualStr("abc", "abd"), false);
  assert.equal(timingSafeEqualStr("abc", "abcd"), false);
});

test("top-up minimums: 9 USD later, first top-up at least first_topup_min_usd (10)", () => {
  assert.equal(topupMinimum({ firstTopupDone: true }), 9);
  assert.equal(topupMinimum({ firstTopupDone: false, firstTopupMinUsd: 10 }), 10);
  assert.equal(topupMinimum({ firstTopupDone: false }), 10);
  assert.equal(topupMinimum({ firstTopupDone: false, firstTopupMinUsd: 15 }), 15);
  assert.equal(topupMinimum({ firstTopupDone: false, firstTopupMinUsd: 5 }), 9);
});

test("validateTopupAmount", () => {
  const first = { firstTopupDone: false, firstTopupMinUsd: 10 };
  const later = { firstTopupDone: true, firstTopupMinUsd: 10 };
  assert.equal(validateTopupAmount("9.99", first).ok, false);
  assert.deepEqual(validateTopupAmount("10", first), { ok: true, amount: 10 });
  assert.deepEqual(validateTopupAmount("9", later), { ok: true, amount: 9 });
  assert.equal(validateTopupAmount("8.99", later).ok, false);
  assert.deepEqual(validateTopupAmount("$1,250.50", later), { ok: true, amount: 1250.5 });
  assert.equal(validateTopupAmount("10.001", later).ok, false);
  assert.equal(validateTopupAmount("-20", later).ok, false);
  assert.equal(validateTopupAmount("abc", later).ok, false);
  assert.equal(validateTopupAmount(Number.NaN, later).ok, false);
  assert.equal(validateTopupAmount("20000", later).ok, false);
  const r = validateTopupAmount("5", first);
  assert.ok(!r.ok && /first top-up/.test(r.error));
});

test("parseUsd", () => {
  assert.equal(parseUsd("25"), 25);
  assert.equal(parseUsd(" $ 25.5 "), 25.5);
  assert.ok(Number.isNaN(parseUsd("25.")));
  assert.ok(Number.isNaN(parseUsd("")));
});

test("phone: international format only", () => {
  assert.equal(normalizePhone("+61 412 345 678"), "+61412345678");
  assert.equal(normalizePhone("0061412345678"), "+61412345678");
  assert.equal(normalizePhone("+1 (415) 555-0123"), "+14155550123");
  assert.equal(normalizePhone("0412345678"), null);
  assert.equal(normalizePhone("+0123"), null);
});

test("card view never carries number or cvv", () => {
  const v = toCardView({ id: "pp_1", status: "active", last4: "4242", balance_usd: 50, number: "4111111111111111", cvv: "123" });
  assert.equal(JSON.stringify(v).includes("4111"), false);
  assert.equal(JSON.stringify(v).includes("123\""), false);
  assert.equal(v.last4, "4242");
  assert.equal(v.firstTopupDone, true);
  const fresh = toCardView({ id: "pp_2", status: "active", activation_pending: true, first_topup_min_usd: 10 });
  assert.equal(fresh.firstTopupDone, false);
  assert.equal(fresh.activationPending, true);
});

test("error messages: 402 and 409", () => {
  assert.match(vibedErrorMessage(402, "INSUFFICIENT_BALANCE"), /balance/);
  assert.match(vibedErrorMessage(409, "CARD_NOT_ACTIVE"), /switched on/);
  assert.match(vibedErrorMessage(409, null), /ready/);
});

test("card session: signed, expiring, key-bound", async () => {
  const t = Date.UTC(2026, 11, 16);
  const tok = await signCardSession("Wallet111", "key-a", t);
  assert.equal(await verifyCardSession(tok, "key-a", t + 1000), "Wallet111");
  assert.equal(await verifyCardSession(tok, "key-b", t + 1000), null);
  assert.equal(await verifyCardSession(tok, "key-a", t + 13 * 3600 * 1000), null);
  const [p, s] = tok.split(".");
  const forged = btoa(JSON.stringify({ w: "Other", e: 9e9 })).replace(/=+$/, "") + "." + s;
  assert.equal(await verifyCardSession(forged, "key-a", t), null);
  assert.ok(p);
});
