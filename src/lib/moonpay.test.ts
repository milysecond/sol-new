/** MoonPay Hosted buy + off-ramp (sell) URL tests. Offline. Run: npm run test:moonpay */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { buildMoonpayBuyUrl, buildMoonpaySellUrl } from "./moonpay";
import { isMoonpayWidgetUrl } from "./ramp";

const W = "2qmhbKEPMLXf3FCNYVYedh22NKSzgWNigkM3nvz9AK9P";
// Dummy values for offline signing checks only (not real keys).
const PK_TEST = "pk_test_dummy_for_unit_tests";
const SK_TEST = "sk_test_dummy_for_unit_tests";

function withKeys<T>(pk: string, sk: string, fn: () => T): T {
  const prevPk = process.env.MOONPAY_PUBLISHABLE_KEY;
  const prevSk = process.env.MOONPAY_SECRET_KEY;
  process.env.MOONPAY_PUBLISHABLE_KEY = pk;
  process.env.MOONPAY_SECRET_KEY = sk;
  try {
    return fn();
  } finally {
    if (prevPk === undefined) delete process.env.MOONPAY_PUBLISHABLE_KEY;
    else process.env.MOONPAY_PUBLISHABLE_KEY = prevPk;
    if (prevSk === undefined) delete process.env.MOONPAY_SECRET_KEY;
    else process.env.MOONPAY_SECRET_KEY = prevSk;
  }
}

function splitSigned(url: string) {
  const u = new URL(url);
  const idx = u.search.lastIndexOf("&signature=");
  assert.ok(idx > 0, "signature param present and last");
  const signedQuery = u.search.slice(0, idx);
  const sig = decodeURIComponent(u.search.slice(idx + "&signature=".length));
  return { u, signedQuery, sig };
}

function expectedSig(signedQuery: string, sk: string) {
  return crypto.createHmac("sha256", sk).update(signedQuery).digest("base64");
}

test("sell: sandbox host with test keys, signed refundWalletAddress", () => {
  const { url, testMode } = withKeys(PK_TEST, SK_TEST, () =>
    buildMoonpaySellUrl({ wallet: W, asset: "SOL", redirectURL: "https://sol.new/get?moonpay=sold" }),
  );
  assert.equal(testMode, true);
  const { u, signedQuery, sig } = splitSigned(url);
  assert.equal(u.origin, "https://sell-sandbox.moonpay.com");
  assert.equal(u.searchParams.get("apiKey"), PK_TEST);
  assert.equal(u.searchParams.get("baseCurrencyCode"), "sol");
  assert.equal(u.searchParams.get("quoteCurrencyCode"), "aud");
  assert.equal(u.searchParams.get("refundWalletAddress"), W);
  assert.equal(u.searchParams.get("colorCode"), "#8D54FF");
  assert.equal(u.searchParams.get("redirectURL"), "https://sol.new/get?moonpay=sold");
  assert.equal(u.searchParams.get("baseCurrencyAmount"), null);
  assert.equal(sig, expectedSig(signedQuery, SK_TEST));
});

test("sell: USDC maps to usdc_sol, amount + email + fiat", () => {
  const { url } = withKeys(PK_TEST, SK_TEST, () =>
    buildMoonpaySellUrl({ wallet: W, asset: "USDC", amount: 12.5, fiatCurrency: "USD", email: "a@example.com" }),
  );
  const { u, signedQuery, sig } = splitSigned(url);
  assert.equal(u.searchParams.get("baseCurrencyCode"), "usdc_sol");
  assert.equal(u.searchParams.get("quoteCurrencyCode"), "usd");
  assert.equal(u.searchParams.get("baseCurrencyAmount"), "12.5");
  assert.equal(u.searchParams.get("email"), "a@example.com");
  assert.equal(sig, expectedSig(signedQuery, SK_TEST));
});

test("sell: live host when publishable key is not pk_test", () => {
  const { url, testMode } = withKeys("pk_live_dummy", "sk_live_dummy", () => buildMoonpaySellUrl({ wallet: W }));
  assert.equal(testMode, false);
  assert.equal(new URL(url).origin, "https://sell.moonpay.com");
});

test("sell: tampered query fails signature check", () => {
  const { url } = withKeys(PK_TEST, SK_TEST, () => buildMoonpaySellUrl({ wallet: W }));
  const { signedQuery, sig } = splitSigned(url);
  const tampered = signedQuery.replace("quoteCurrencyCode=aud", "quoteCurrencyCode=usd");
  assert.notEqual(sig, expectedSig(tampered, SK_TEST));
});

test("sell: throws when not configured", () => {
  withKeys("", "", () => {
    assert.throws(() => buildMoonpaySellUrl({ wallet: W }), /not configured/);
  });
});

test("buy: colorCode is flat #8D54FF and still signed", () => {
  const { url } = withKeys(PK_TEST, SK_TEST, () => buildMoonpayBuyUrl({ wallet: W, fiatAmount: 50 }));
  const { u, signedQuery, sig } = splitSigned(url);
  assert.equal(u.origin, "https://buy-sandbox.moonpay.com");
  assert.equal(u.searchParams.get("colorCode"), "#8D54FF");
  assert.equal(u.searchParams.get("walletAddress"), W);
  assert.equal(sig, expectedSig(signedQuery, SK_TEST));
});

test("isMoonpayWidgetUrl allows only MoonPay buy/sell hosts over https", () => {
  assert.equal(isMoonpayWidgetUrl("https://sell-sandbox.moonpay.com/?apiKey=x"), true);
  assert.equal(isMoonpayWidgetUrl("https://sell.moonpay.com/?apiKey=x"), true);
  assert.equal(isMoonpayWidgetUrl("https://buy-sandbox.moonpay.com/?apiKey=x"), true);
  assert.equal(isMoonpayWidgetUrl("http://sell.moonpay.com/"), false);
  assert.equal(isMoonpayWidgetUrl("https://sell.moonpay.com.evil.example/"), false);
  assert.equal(isMoonpayWidgetUrl("https://evil.example/"), false);
  assert.equal(isMoonpayWidgetUrl(null), false);
});
