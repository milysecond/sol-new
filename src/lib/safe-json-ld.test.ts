/**
 * Audit H-1 tests: JSON-LD escaping, /api/token validation, CSP coverage.
 * Run: npm run test:xss
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { safeJsonLd } from "./safe-json-ld";
import { validateTokenPost, capText, safeImageUrl, TOKEN_LIMITS } from "./token-input";
import { isWalletPath } from "./csp";

test("safeJsonLd escapes script breakout and round-trips", () => {
  const evil = {
    name: "</script><script>alert(1)</script>",
    d: "a<b>c&d\u2028e\u2029f",
    nested: { x: ["<!--", "-->", "<img src=x onerror=alert(1)>"] },
  };
  const out = safeJsonLd(evil);
  assert.ok(!/[<>&\u2028\u2029]/.test(out), "no raw <, >, &, U+2028, U+2029");
  assert.ok(!out.toLowerCase().includes("</script"));
  assert.ok(out.includes("\\u003c/script\\u003e"));
  assert.ok(out.includes("\\u0026"));
  assert.ok(out.includes("\\u2028") && out.includes("\\u2029"));
  assert.deepEqual(JSON.parse(out), evil);
});

test("safeJsonLd handles undefined and plain data", () => {
  assert.equal(safeJsonLd(undefined), "null");
  assert.deepEqual(JSON.parse(safeJsonLd({ a: 1, b: "x" })), { a: 1, b: "x" });
});

const wallet = Keypair.generate().publicKey.toBase58();
const mint = Keypair.generate().publicKey.toBase58();
const ok = () => ({
  wallet,
  name: "Test",
  symbol: "TST",
  description: "d",
  imageUrl: "https://arweave.net/abc",
  metadataUri: "https://gateway.irys.xyz/abc",
  mintAddress: mint,
  network: "mainnet",
});

test("validateTokenPost accepts a normal body", () => {
  assert.equal(validateTokenPost(ok()), null);
  assert.equal(validateTokenPost({ wallet, name: "T", symbol: "T" }), null);
});

test("validateTokenPost rejects bad mint / wallet", () => {
  assert.equal(validateTokenPost({ ...ok(), mintAddress: "not-a-pubkey" }), "Invalid mintAddress");
  assert.equal(validateTokenPost({ ...ok(), mintAddress: "0OIl" + "1".repeat(40) }), "Invalid mintAddress");
  assert.equal(validateTokenPost({ ...ok(), wallet: "x" }), "Invalid wallet");
});

test("validateTokenPost rejects non-https URLs", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,<script>1</script>", "http://example.com/a.png", "//evil.com/a.png", "ipfs://abc"]) {
    assert.equal(validateTokenPost({ ...ok(), imageUrl: bad }), "Invalid imageUrl", bad);
    assert.equal(validateTokenPost({ ...ok(), metadataUri: bad }), "Invalid metadataUri", bad);
  }
});

test("validateTokenPost enforces length caps and types", () => {
  assert.equal(validateTokenPost({ ...ok(), name: "n".repeat(TOKEN_LIMITS.name + 1) }), "Invalid name");
  assert.equal(validateTokenPost({ ...ok(), symbol: "s".repeat(TOKEN_LIMITS.symbol + 1) }), "Invalid symbol");
  assert.equal(validateTokenPost({ ...ok(), description: "d".repeat(TOKEN_LIMITS.description + 1) }), "Invalid description");
  assert.equal(validateTokenPost({ ...ok(), imageUrl: "https://a.co/" + "x".repeat(TOKEN_LIMITS.url) }), "Invalid imageUrl");
  assert.equal(validateTokenPost({ ...ok(), description: { a: 1 } }), "Invalid description");
  assert.equal(validateTokenPost({ ...ok(), name: 5 }), "Invalid name");
  assert.equal(validateTokenPost({ ...ok(), network: "evil" }), "Invalid network");
  assert.equal(validateTokenPost({ name: "a" }), "Missing fields");
  assert.equal(validateTokenPost(null), "Invalid body");
});

test("off-chain metadata helpers cap and filter", () => {
  assert.equal(capText("a".repeat(1000), 10), "aaaaaaaaaa");
  assert.equal(capText({ x: 1 }, 10), null);
  assert.equal(safeImageUrl("javascript:alert(1)"), null);
  assert.equal(safeImageUrl("https://ok.example/i.png"), "https://ok.example/i.png");
});

test("/token and /token/<mint> get the wallet-page CSP", () => {
  assert.ok(isWalletPath("/token"));
  assert.ok(isWalletPath(`/token/${mint}`));
  assert.ok(isWalletPath("/TOKEN/abc"));
  assert.ok(!isWalletPath("/tokenomics"));
});
