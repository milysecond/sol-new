/** /ramp query parsing + Stripe redirect guard tests. Run: npm run test:ramp */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isStripeOnrampUrl, parseRampAsset, parseRampParams, savedWalletFrom } from "./ramp";

const W = "2qmhbKEPMLXf3FCNYVYedh22NKSzgWNigkM3nvz9AK9P";

test("no params: defaults to SOL, no address, no amount", () => {
  assert.deepEqual(parseRampParams(""), {
    address: null, invalidAddress: null, asset: "sol", amountUsd: null, amountError: null,
  });
});

test("address / wallet aliases", () => {
  for (const k of ["address", "wallet", "wallet_address", "walletAddress", "to"]) {
    assert.equal(parseRampParams(`?${k}=${W}`).address, W, k);
  }
  assert.equal(parseRampParams(`?address=solana:${W}`).address, W);
});

test("invalid address is reported, not used", () => {
  const p = parseRampParams("?address=not-a-wallet");
  assert.equal(p.address, null);
  assert.equal(p.invalidAddress, "not-a-wallet");
});

test("currency / asset aliases and values", () => {
  assert.equal(parseRampParams("?currency=usdc").asset, "usdc");
  assert.equal(parseRampParams("?asset=USDC").asset, "usdc");
  assert.equal(parseRampParams("?token=solana").asset, "sol");
  assert.equal(parseRampParams("?currency=eth").asset, "sol");
  assert.equal(parseRampAsset("nope"), null);
});

test("amount bounds $5–$10,000", () => {
  assert.equal(parseRampParams("?amount=50").amountUsd, 50);
  assert.equal(parseRampParams("?amountUsd=12.345").amountUsd, 12.35);
  assert.equal(parseRampParams("?usd=$25").amountUsd, 25);
  assert.equal(parseRampParams("?amount=5").amountUsd, 5);
  assert.equal(parseRampParams("?amount=10000").amountUsd, 10000);
  for (const bad of ["4.99", "10001", "abc", "-20"]) {
    const p = parseRampParams(`?amount=${bad}`);
    assert.equal(p.amountUsd, null, bad);
    assert.ok(p.amountError, bad);
  }
});

test("full deeplink", () => {
  assert.deepEqual(parseRampParams(`?address=${W}&currency=usdc&amount=50`), {
    address: W, invalidAddress: null, asset: "usdc", amountUsd: 50, amountError: null,
  });
});

test("saved wallet from storage", () => {
  assert.equal(savedWalletFrom({ getItem: () => W }), W);
  assert.equal(savedWalletFrom({ getItem: () => "junk" }), null);
  assert.equal(savedWalletFrom({ getItem: () => null }), null);
  assert.equal(savedWalletFrom(null), null);
  assert.equal(savedWalletFrom({ getItem: () => { throw new Error("blocked"); } }), null);
});

test("only Stripe-hosted https checkout URLs are followed", () => {
  assert.equal(isStripeOnrampUrl("https://crypto.link.com/?session=abc"), true);
  assert.equal(isStripeOnrampUrl("https://checkout.stripe.com/x"), true);
  assert.equal(isStripeOnrampUrl("http://crypto.link.com/x"), false);
  assert.equal(isStripeOnrampUrl("https://crypto.link.com.evil.example/x"), false);
  assert.equal(isStripeOnrampUrl("https://evil.example/?u=crypto.link.com"), false);
  assert.equal(isStripeOnrampUrl("javascript:alert(1)"), false);
  assert.equal(isStripeOnrampUrl(null), false);
});
