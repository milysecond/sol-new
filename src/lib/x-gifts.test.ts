import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import {
  normalizeXHandle,
  parseExpirySec,
  checkClaimAuthorization,
  checkRefundAuthorization,
  buildXGiftFundingV1Tx,
  buildXGiftSweepV1Tx,
  signV1TransactionWithKeypair,
  xGiftClaimMemo,
  xGiftRefundMemo,
  checkCancelEligibility,
  filterVisibleSentXGifts,
  SPL_MEMO_PROGRAM_ID,
  X_GIFT_DEFAULT_EXPIRY_SEC,
} from "@/lib/x-gifts";
import {
  encryptEscrowSeed,
  decryptEscrowSeed,
  createXSessionToken,
  verifyXSessionToken,
  generatePkcePair,
} from "@/lib/x-gifts-crypto";
import {
  SOLANA_V1_VERSION_BYTE,
  parseV1Transaction,
  verifyV1TransactionSignatures,
} from "@/lib/solana-v1-tx";

const TEST_KEY_1 = Buffer.from(new Uint8Array(32).fill(7)).toString("base64");
const TEST_KEY_2 = Buffer.from(new Uint8Array(32).fill(9)).toString("base64");
const TEST_SESSION_SECRET = Buffer.from(new Uint8Array(32).fill(42)).toString("base64");
const TEST_BLOCKHASH = bs58.encode(new Uint8Array(32).fill(3));

describe("X handle validation & normalization", () => {
  it("normalizes valid handles with or without leading @ and lowercases them", () => {
    assert.equal(normalizeXHandle("@MetaSal_"), "metasal_");
    assert.equal(normalizeXHandle("  sol_new123  "), "sol_new123");
    assert.equal(normalizeXHandle("a"), "a");
    assert.equal(normalizeXHandle("123456789012345"), "123456789012345");
  });

  it("rejects invalid handles", () => {
    assert.equal(normalizeXHandle(""), null);
    assert.equal(normalizeXHandle("@"), null);
    assert.equal(normalizeXHandle("@@double"), null);
    assert.equal(normalizeXHandle("has-dash"), null);
    assert.equal(normalizeXHandle("has space"), null);
    assert.equal(normalizeXHandle("1234567890123456"), null); // 16 chars
    assert.equal(normalizeXHandle(null), null);
  });

  it("validates expiry bounds (1h..30d, default 7d)", () => {
    assert.deepEqual(parseExpirySec(undefined), { ok: true, value: X_GIFT_DEFAULT_EXPIRY_SEC });
    assert.deepEqual(parseExpirySec(3600), { ok: true, value: 3600 });
    assert.deepEqual(parseExpirySec(2_592_000), { ok: true, value: 2_592_000 });
    assert.equal(parseExpirySec(3599).ok, false);
    assert.equal(parseExpirySec(2_592_001).ok, false);
    assert.equal(parseExpirySec(12.5).ok, false);
  });
});

describe("AES-256-GCM escrow encryption with giftId AAD", () => {
  it("encrypts and decrypts a 32-byte seed with matching giftId", async () => {
    const seed = new Uint8Array(32);
    for (let i = 0; i < 32; i++) seed[i] = i + 1;

    const { encSeed, encIv } = await encryptEscrowSeed(seed, "gift_abc123", TEST_KEY_1);
    const decrypted = await decryptEscrowSeed(encSeed, encIv, "gift_abc123", TEST_KEY_1);
    assert.deepEqual(decrypted, seed);
  });

  it("rejects decryption when giftId AAD does not match", async () => {
    const seed = new Uint8Array(32).fill(5);
    const { encSeed, encIv } = await encryptEscrowSeed(seed, "gift_one", TEST_KEY_1);
    await assert.rejects(() =>
      decryptEscrowSeed(encSeed, encIv, "gift_two", TEST_KEY_1),
    );
  });

  it("rejects decryption when key does not match", async () => {
    const seed = new Uint8Array(32).fill(5);
    const { encSeed, encIv } = await encryptEscrowSeed(seed, "gift_one", TEST_KEY_1);
    await assert.rejects(() =>
      decryptEscrowSeed(encSeed, encIv, "gift_one", TEST_KEY_2),
    );
  });
});

describe("X session cookie token & PKCE", () => {
  it("creates and verifies a valid session token", async () => {
    const now = 1_700_000_000;
    const token = await createXSessionToken(
      { xId: "999111", username: "MetaSal_" },
      TEST_SESSION_SECRET,
      now,
    );
    const verified = await verifyXSessionToken(token, TEST_SESSION_SECRET, now + 60);
    assert.ok(verified);
    assert.equal(verified.xId, "999111");
    assert.equal(verified.username, "metasal_");
  });

  it("rejects tampered tokens and expired tokens", async () => {
    const now = 1_700_000_000;
    const token = await createXSessionToken(
      { xId: "999111", username: "metasal_" },
      TEST_SESSION_SECRET,
      now,
      900,
    );
    // Tamper ciphertext
    const tampered = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
    assert.equal(await verifyXSessionToken(tampered, TEST_SESSION_SECRET, now + 10), null);
    // Expired
    assert.equal(await verifyXSessionToken(token, TEST_SESSION_SECRET, now + 901), null);
    // Wrong secret
    assert.equal(await verifyXSessionToken(token, TEST_KEY_1, now + 10), null);
  });

  it("generates valid PKCE S256 verifier and challenge", async () => {
    const { codeVerifier, codeChallenge } = await generatePkcePair();
    assert.ok(codeVerifier.length >= 43);
    assert.ok(codeChallenge.length >= 43);
    assert.notEqual(codeVerifier, codeChallenge);
  });
});

describe("Claim & refund authorization", () => {
  const baseGift = {
    sender: "SenderPubkey1111111111111111111111111111111",
    recipientHandle: "metasal_",
    recipientXId: null as string | null,
    status: "funded" as const,
    expiresAt: 1_700_010_000,
  };

  it("allows case-insensitive handle match before expiry", () => {
    const res = checkClaimAuthorization(
      baseGift,
      { xId: "42", username: "MetaSal_" },
      1_700_000_000,
    );
    assert.deepEqual(res, { ok: true });
  });

  it("enforces bound recipient_x_id even after handle rename", () => {
    const bound = { ...baseGift, recipientXId: "42" };
    // Original user renamed their handle -> still allowed because xId matches!
    assert.deepEqual(
      checkClaimAuthorization(bound, { xId: "42", username: "new_handle" }, 1_700_000_000),
      { ok: true },
    );
    // Hijacker grabbed old handle -> rejected because xId differs!
    const hijack = checkClaimAuthorization(
      bound,
      { xId: "999", username: "metasal_" },
      1_700_000_000,
    );
    assert.equal(hijack.ok, false);
    if (!hijack.ok) assert.equal(hijack.status, 403);
  });

  it("rejects mismatched handle and expired gifts", () => {
    const wrongUser = checkClaimAuthorization(
      baseGift,
      { xId: "77", username: "someone_else" },
      1_700_000_000,
    );
    assert.equal(wrongUser.ok, false);
    if (!wrongUser.ok) assert.equal(wrongUser.status, 403);

    const expired = checkClaimAuthorization(
      baseGift,
      { xId: "42", username: "metasal_" },
      1_700_010_000,
    );
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.status, 410);
  });

  it("rejects refund before expiry and allows sender refund at/after expiry", () => {
    const tooEarly = checkRefundAuthorization(baseGift, baseGift.sender, 1_700_009_999);
    assert.equal(tooEarly.ok, false);
    if (!tooEarly.ok) assert.equal(tooEarly.status, 400);

    const wrongSender = checkRefundAuthorization(baseGift, "OtherWallet", 1_700_020_000);
    assert.equal(wrongSender.ok, false);
    if (!wrongSender.ok) assert.equal(wrongSender.status, 403);

    const okRefund = checkRefundAuthorization(baseGift, baseGift.sender, 1_700_010_000);
    assert.deepEqual(okRefund, { ok: true });
  });
});

describe("Solana v1 funding, claim, and refund transactions + SPL Memo", () => {
  it("builds and signs a Solana v1 funding tx with SPL Memo", () => {
    const sender = Keypair.generate();
    const gift = Keypair.generate();

    const built = buildXGiftFundingV1Tx({
      giftId: "abc123",
      recipientHandle: "metasal_",
      sender: sender.publicKey,
      giftPubkey: gift.publicKey,
      amountBase: BigInt(100_000_000),
      token: "SOL",
      network: "mainnet",
      decimals: 9,
      recentBlockhash: TEST_BLOCKHASH,
    });

    assert.equal(built.raw[0], SOLANA_V1_VERSION_BYTE);
    const signed = signV1TransactionWithKeypair(
      built.raw,
      sender.secretKey,
      sender.publicKey.toBase58(),
    );
    assert.equal(verifyV1TransactionSignatures(signed), true);

    const parsed = parseV1Transaction(signed);
    const memoIx = parsed.instructions.find(
      (ix) => parsed.accountKeys[ix.programIdIndex] === SPL_MEMO_PROGRAM_ID.toBase58(),
    );
    assert.ok(memoIx, "Expected SPL Memo instruction in funding v1 tx");
    assert.equal(
      Buffer.from(memoIx.data).toString("utf8"),
      "sol.new X gift abc123 for @metasal_",
    );
  });

  it("builds a sponsored Solana v1 claim sweep tx with SPL Memo and valid signatures", () => {
    const gift = Keypair.generate();
    const feePayer = Keypair.generate();
    const destination = Keypair.generate().publicKey;
    const memo = xGiftClaimMemo("abc123", "MetaSal_");

    const built = buildXGiftSweepV1Tx({
      giftKeypair: gift,
      destination,
      lamports: 100_000_000,
      tokens: [],
      memo,
      recentBlockhash: TEST_BLOCKHASH,
      feePayerKeypair: feePayer,
    });

    assert.equal(built.raw[0], SOLANA_V1_VERSION_BYTE);
    assert.equal(verifyV1TransactionSignatures(built.raw), true);

    const parsed = parseV1Transaction(built.raw);
    assert.equal(parsed.accountKeys[0], feePayer.publicKey.toBase58());
    const memoIx = parsed.instructions.find(
      (ix) => parsed.accountKeys[ix.programIdIndex] === SPL_MEMO_PROGRAM_ID.toBase58(),
    );
    assert.ok(memoIx, "Expected SPL Memo instruction in claim v1 tx");
    assert.equal(
      Buffer.from(memoIx.data).toString("utf8"),
      "sol.new X gift abc123 to @metasal_",
    );
  });

  it("builds a self-paid Solana v1 refund sweep tx with SPL Memo and valid signature", () => {
    const gift = Keypair.generate();
    const sender = Keypair.generate().publicKey;
    const memo = xGiftRefundMemo("abc123");

    const built = buildXGiftSweepV1Tx({
      giftKeypair: gift,
      destination: sender,
      lamports: 50_000_000,
      tokens: [],
      memo,
      recentBlockhash: TEST_BLOCKHASH,
      feePayerKeypair: null,
    });

    assert.equal(built.raw[0], SOLANA_V1_VERSION_BYTE);
    assert.equal(verifyV1TransactionSignatures(built.raw), true);

    const parsed = parseV1Transaction(built.raw);
    assert.equal(parsed.accountKeys[0], gift.publicKey.toBase58());
    const memoIx = parsed.instructions.find(
      (ix) => parsed.accountKeys[ix.programIdIndex] === SPL_MEMO_PROGRAM_ID.toBase58(),
    );
    assert.ok(memoIx, "Expected SPL Memo instruction in refund v1 tx");
    assert.equal(
      Buffer.from(memoIx.data).toString("utf8"),
      "sol.new X gift abc123 refund",
    );
  });
});

import "@/lib/x-handle-lookup.test";

describe("X gift v1 loaded-accounts data size limit (mainnet MaxLoadedAccountsDataSizeExceeded fix)", () => {
  it("funding (SOL + USDC) and sweep v1 txs set a loaded-accounts limit that covers program accounts", () => {
    const sender = Keypair.generate();
    const gift = Keypair.generate();
    for (const token of ["SOL", "USDC"]) {
      const built = buildXGiftFundingV1Tx({
        giftId: "abc123",
        recipientHandle: "elonmusk",
        sender: sender.publicKey,
        giftPubkey: gift.publicKey,
        amountBase: BigInt(1_000_000),
        token,
        network: "mainnet",
        decimals: token === "SOL" ? 9 : 6,
        recentBlockhash: TEST_BLOCKHASH,
      });
      const cfg = parseV1Transaction(built.raw).config;
      assert.ok(
        (cfg.loadedAccountsDataSizeLimit ?? 0) >= 1024 * 1024,
        token + " funding limit too small: " + cfg.loadedAccountsDataSizeLimit,
      );
    }
    const sweep = buildXGiftSweepV1Tx({
      giftKeypair: gift,
      destination: sender.publicKey,
      lamports: 1_000_000,
      tokens: [],
      memo: xGiftRefundMemo("abc123"),
      recentBlockhash: TEST_BLOCKHASH,
      feePayerKeypair: null,
    });
    assert.ok((parseV1Transaction(sweep.raw).config.loadedAccountsDataSizeLimit ?? 0) >= 1024 * 1024);
  });
});

describe("Canceling unfunded X gift drafts", () => {
  const base = { sender: "SenderWallet111", status: "awaiting_funding" as const };

  it("allows the sender to cancel an awaiting_funding draft", () => {
    assert.deepEqual(checkCancelEligibility(base, base.sender), { ok: true });
  });

  it("refuses to cancel funded, claimed, refunded gifts", () => {
    for (const status of ["funded", "claiming", "claimed", "refunding", "refunded"] as const) {
      const r = checkCancelEligibility({ ...base, status }, base.sender);
      assert.equal(r.ok, false, status);
      if (!r.ok) assert.equal(r.status, 409);
    }
  });

  it("refuses cancel by anyone other than the sender", () => {
    const r = checkCancelEligibility(base, "OtherWallet");
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 403);
  });

  it("hides canceled rows from the sent gifts list", () => {
    const rows = [
      { id: "a", status: "funded" as const },
      { id: "b", status: "canceled" as const },
      { id: "c", status: "awaiting_funding" as const },
    ];
    assert.deepEqual(filterVisibleSentXGifts(rows).map((r) => r.id), ["a", "c"]);
  });
});

import { formatWithThousandsCommas, formatXGiftAmount } from "@/lib/x-gifts";
import { isValidFeePayerAccount } from "@/lib/fee-payer";
import { SystemProgram } from "@solana/web3.js";

describe("Thousands commas in displayed gift amounts", () => {
  it("adds commas to the integer part only", () => {
    assert.equal(formatWithThousandsCommas("1000"), "1,000");
    assert.equal(formatWithThousandsCommas("1234567.89"), "1,234,567.89");
    assert.equal(formatWithThousandsCommas("0.01"), "0.01");
    assert.equal(formatWithThousandsCommas("999"), "999");
    assert.equal(formatWithThousandsCommas("123456789012345678.123456789"), "123,456,789,012,345,678.123456789");
    assert.equal(formatWithThousandsCommas(""), "");
    assert.equal(formatWithThousandsCommas("1,"), "1,");
  });

  it("formats X gift amounts with commas and no trailing zeros", () => {
    assert.equal(formatXGiftAmount("10000000000", 6), "10,000");
    assert.equal(formatXGiftAmount("1234567890000", 6), "1,234,567.89");
    assert.equal(formatXGiftAmount("10000000", 9), "0.01");
    assert.equal(formatXGiftAmount("2500000000000", 9), "2,500");
  });
});

describe("Sweep fee payer is always account index 0 (writable signer)", () => {
  const TEST_BH = bs58.encode(new Uint8Array(32).fill(7));
  const check = (built: ReturnType<typeof buildXGiftSweepV1Tx>, expected: PublicKey) => {
    const parsed = parseV1Transaction(built.raw);
    assert.equal(parsed.versionByte, SOLANA_V1_VERSION_BYTE);
    assert.equal(parsed.accountKeys[0], expected.toBase58());
    assert.equal(built.accountKeys[0], expected.toBase58());
    // Writable signers occupy indices [0, numRequiredSignatures - numReadonlySignedAccounts).
    assert.ok(parsed.numRequiredSignatures - parsed.numReadonlySignedAccounts >= 1, "index 0 must be a writable signer");
    assert.equal(verifyV1TransactionSignatures(built.raw), true);
  };

  it("sponsored claim and refund put the sponsor at index 0", () => {
    const gift = Keypair.generate();
    const sponsor = Keypair.generate();
    for (const memo of [xGiftClaimMemo("abc123", "elonmusk"), xGiftRefundMemo("abc123")]) {
      const built = buildXGiftSweepV1Tx({
        giftKeypair: gift,
        destination: Keypair.generate().publicKey,
        lamports: 10_005_000,
        tokens: [],
        memo,
        recentBlockhash: TEST_BH,
        feePayerKeypair: sponsor,
      });
      check(built, sponsor.publicKey);
      assert.ok(built.accountKeys.includes(gift.publicKey.toBase58()));
    }
  });

  it("self-paid claim and refund put the escrow at index 0 and leave the fee in the escrow", () => {
    const gift = Keypair.generate();
    for (const memo of [xGiftClaimMemo("abc123", "elonmusk"), xGiftRefundMemo("abc123")]) {
      const built = buildXGiftSweepV1Tx({
        giftKeypair: gift,
        destination: Keypair.generate().publicKey,
        lamports: 10_005_000,
        tokens: [],
        memo,
        recentBlockhash: TEST_BH,
        feePayerKeypair: null,
      });
      check(built, gift.publicKey);
      assert.equal(parsed0IsSystemTransferLeavingFee(built), true);
    }
  });

  function parsed0IsSystemTransferLeavingFee(built: ReturnType<typeof buildXGiftSweepV1Tx>): boolean {
    const parsed = parseV1Transaction(built.raw);
    const transfer = parsed.instructions.find(
      (ix) => parsed.accountKeys[ix.programIdIndex] === SystemProgram.programId.toBase58(),
    );
    if (!transfer) return false;
    const data = Buffer.from(transfer.data);
    const lamports = Number(data.readBigUInt64LE(4));
    // 10,005,000 escrow - 6,000 fee reserve = 9,999,000 swept; 6,000 left pays the fee, ending at 0.
    return lamports === 9_999_000;
  }

  it("rejects sponsor accounts that cannot pay fees (missing, empty, non-system, executable)", () => {
    const sys = SystemProgram.programId;
    assert.equal(isValidFeePayerAccount(null), false);
    assert.equal(isValidFeePayerAccount({ owner: sys, lamports: 0, executable: false }), false);
    assert.equal(isValidFeePayerAccount({ owner: sys, lamports: 5_000, executable: false }), false);
    assert.equal(isValidFeePayerAccount({ owner: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), lamports: 10_000_000, executable: false }), false);
    assert.equal(isValidFeePayerAccount({ owner: sys, lamports: 10_000_000, executable: true }), false);
    assert.equal(isValidFeePayerAccount({ owner: sys, lamports: 10_000_000, executable: false }), true);
  });
});
