import assert from "node:assert/strict";
import test from "node:test";
import { PublicKey } from "@solana/web3.js";
import { cleanSolanaAddress, isValidSolanaAddress, parseSolanaAddress } from "./solana-address";

const VANITY = "MTSLZDJppGh6xUcnrSSbSQE5fgbvCtQ496MqgQTv8c1"; // 44 chars
const SYS = "11111111111111111111111111111111"; // 32 chars
const PDA = PublicKey.findProgramAddressSync([Buffer.from("x")], new PublicKey("SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf"))[0].toBase58();

test("vanity address is 43/44 chars and valid", () => {
  assert.ok(VANITY.length >= 43);
  assert.equal(parseSolanaAddress(VANITY)?.toBase58(), VANITY);
  assert.ok(parseSolanaAddress(VANITY, { requireOnCurve: true }));
});

test("32-char and 44-char addresses are valid", () => {
  assert.equal(SYS.length, 32);
  assert.ok(isValidSolanaAddress(SYS));
  const k = Array.from({ length: 200 }, (_, i) => new PublicKey(new Uint8Array(32).fill(i + 1)).toBase58()).find((a) => a.length === 44);
  assert.ok(k, "found a 44-char key");
  assert.ok(isValidSolanaAddress(k));
});

test("pasted junk is cleaned", () => {
  const variants = [
    ` ${VANITY} `,
    `${VANITY}\n`,
    "\t" + VANITY,
    VANITY.slice(0, 20) + " " + VANITY.slice(20),
    VANITY + "\u200b",
    "\u200e" + VANITY,
    "\ufeff" + VANITY,
    VANITY.slice(0, 10) + "\u00ad" + VANITY.slice(10),
    "\u2060" + VANITY + "\u200d",
    `"${VANITY}"`,
    "`" + VANITY + "`",
    `(${VANITY})`,
    `\u201C${VANITY}\u201D`,
    `solana:${VANITY}`,
    `solana:${VANITY}?amount=1`,
    `https://solscan.io/account/${VANITY}`,
    `https://solscan.io/account/${VANITY}#transfers`,
    `https://explorer.solana.com/address/${VANITY}?cluster=mainnet`,
    `https://sol.new/manage/${VANITY}`,
  ];
  for (const v of variants) {
    assert.equal(cleanSolanaAddress(v), VANITY, JSON.stringify(v));
    assert.equal(parseSolanaAddress(v)?.toBase58(), VANITY, JSON.stringify(v));
  }
});

test("off-curve PDAs parse unless on-curve is required", () => {
  assert.ok(!PublicKey.isOnCurve(new PublicKey(PDA).toBytes()));
  assert.ok(parseSolanaAddress(PDA));
  assert.equal(parseSolanaAddress(PDA, { requireOnCurve: true }), null);
});

test("invalid addresses are rejected", () => {
  for (const bad of [
    "",
    null,
    undefined,
    42,
    VANITY.slice(0, 31),
    VANITY.slice(0, 20) + "…" + VANITY.slice(-4),
    VANITY + "1111", // too long
    "0" + VANITY.slice(1), // 0 is not base58
    VANITY.slice(0, 10) + "O" + VANITY.slice(11), // O is not base58
    "I" + VANITY.slice(1),
    VANITY.toLowerCase(),
    "not-a-key",
    "metasal.sol",
    "z".repeat(44), // 44 base58 chars decoding past 32 bytes
  ]) {
    assert.equal(parseSolanaAddress(bad), null, String(bad));
    assert.equal(isValidSolanaAddress(bad), false);
  }
});

test("domains pass through cleaned", () => {
  assert.equal(cleanSolanaAddress(" metasal.sol "), "metasal.sol");
});
