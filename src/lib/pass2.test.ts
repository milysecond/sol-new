/**
 * Audit Pass 2 Critical/High tests (P2-C1, P2-H1..H6). Run: npm run test:pass2
 * DB tests use a temp local libsql file (TURSO_URL set by the runner).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { NextRequest } from "next/server";
import {
  db,
  initDb,
  createFairRaffle,
  getFairRaffleById,
  registerRaffleEntry,
  isDepositSigUsed,
  markRaffleFunded,
  claimRaffleTransition,
  upsertBridgeCustomer,
  getBridgeCustomerByWallet,
} from "./db";
import { checkDepositTx, PayoutError, sqliteUtcToSec, type DepositTxLike } from "./raffle-escrow";
import { drawAndPayout, RaffleClaimError } from "./raffle-draw";
import {
  signWalletAuth,
  verifyWalletAuth,
  walletAuthFromRequest,
  walletAuthHeaders,
  walletAuthMessage,
  WALLET_AUTH_MAX_AGE_MS,
} from "./wallet-auth";
import { requireBridgeWallet } from "./bridge-auth";
import { verifyOrynthWebhook } from "./orynth";
import { verifyBridgeWebhookSignature } from "./bridge";
import { POST as bridgeWebhookPOST } from "../app/api/bridge/webhook/route";
import { POST as orynthWebhookPOST } from "../app/api/orynth/webhook/route";
import { canonicalSiteOrigin, checkGeoLock, isGeoLocked, publicDrop, publicGeoSummary, type PoapDrop } from "./poap";
import { lockPoapMint, releasePoapMint, finishPoapMint, reservePoapClaim } from "./poap-claims";
import { safeFetchBytes } from "./safe-fetch";
import { isLegacyInsecure, LegacyWalletError, scrubLegacyWalletRecords } from "./passkey-wallet";
import { buildTokenSweepIxs, planSweepChunks, solSweepLamports } from "./legacy-sweep";

const kp = () => Keypair.generate();
const seed = (k: Keypair) => k.secretKey.slice(0, 32);

let dbReady: Promise<void> | null = null;
const ready = () => (dbReady ??= initDb());

// ── P2-C1: deposit verification ──────────────────────────────────────────
const CREATOR = kp().publicKey.toBase58();
const ESCROW = kp().publicKey.toBase58();
const ATTACKER = kp().publicKey.toBase58();
const MINT = kp().publicKey.toBase58();
const CREATED = "2026-12-12 00:00:00";
const CREATED_SEC = sqliteUtcToSec(CREATED)!;

function depTx(o: {
  err?: unknown; signer?: string; blockTime?: number;
  creatorPre?: string; creatorPost?: string; escrowPre?: string; escrowPost?: string; sender?: string;
} = {}): DepositTxLike {
  const sender = o.sender ?? CREATOR;
  return {
    blockTime: o.blockTime ?? CREATED_SEC + 30,
    meta: {
      err: o.err ?? null,
      preTokenBalances: [
        { accountIndex: 1, mint: MINT, owner: sender, uiTokenAmount: { amount: o.creatorPre ?? "1000" } },
        { accountIndex: 2, mint: MINT, owner: ESCROW, uiTokenAmount: { amount: o.escrowPre ?? "5000" } },
      ],
      postTokenBalances: [
        { accountIndex: 1, mint: MINT, owner: sender, uiTokenAmount: { amount: o.creatorPost ?? "0" } },
        { accountIndex: 2, mint: MINT, owner: ESCROW, uiTokenAmount: { amount: o.escrowPost ?? "6000" } },
      ],
    },
    transaction: { message: { accountKeys: [{ pubkey: o.signer ?? CREATOR, signer: true }] } },
  };
}
const depOpts = { creator: CREATOR, escrow: ESCROW, mint: MINT, amountRaw: BigInt(1000), createdAt: CREATED };

test("P2-C1: a fresh creator-signed deposit of the full prize is accepted", () => {
  assert.deepEqual(checkDepositTx(depTx(), depOpts), { ok: true });
});
test("P2-C1: failed / missing tx rejected", () => {
  assert.equal(checkDepositTx(depTx({ err: { InstructionError: [0, "x"] } }), depOpts).ok, false);
  assert.equal(checkDepositTx(null, depOpts).ok, false);
});
test("P2-C1: someone else's deposit to the shared escrow is rejected (sender binding)", () => {
  const r = checkDepositTx(depTx({ signer: ATTACKER, sender: ATTACKER }), depOpts);
  assert.equal(r.ok, false);
  // creator signed but tokens came from another owner
  assert.equal(checkDepositTx(depTx({ sender: ATTACKER }), depOpts).ok, false);
});
test("P2-C1: escrow must rise by >= prize", () => {
  assert.equal(checkDepositTx(depTx({ escrowPost: "5999" }), depOpts).ok, false);
});
test("P2-C1: deposits older than the raffle (replay) are rejected; 60s skew allowed", () => {
  assert.equal(checkDepositTx(depTx({ blockTime: CREATED_SEC - 3600 }), depOpts).ok, false);
  assert.equal(checkDepositTx(depTx({ blockTime: CREATED_SEC - 59 }), depOpts).ok, true);
  assert.equal(checkDepositTx(depTx({ blockTime: CREATED_SEC - 61 }), depOpts).ok, false);
});

let raffleN = 0;
async function newRaffle(extra: { closesAt?: string } = {}) {
  await ready();
  const id = `raffle_test_${Date.now().toString(36)}_${raffleN++}`;
  await createFairRaffle({
    id, slug: id, title: "t", prizeMint: MINT, prizeSymbol: "T", prizeAmountUi: "1",
    prizeDecimals: 0, prizeAmountRaw: "1000", prizeProgramId: TOKEN_PROGRAM_ID.toBase58(),
    creatorWallet: CREATOR, closesAt: extra.closesAt ?? "2026-12-12 01:00:00",
  });
  return id;
}

test("P2-C1: a deposit signature can fund only one raffle (DB check + unique index)", async () => {
  const a = await newRaffle();
  const b = await newRaffle();
  const sig = bs58.encode(new Uint8Array(64).fill(7));
  assert.equal(await isDepositSigUsed(sig), false);
  assert.equal(await markRaffleFunded({ id: a, depositSig: sig }), true);
  assert.equal(await isDepositSigUsed(sig), true);
  assert.equal(await markRaffleFunded({ id: b, depositSig: sig }), false);
  assert.equal((await getFairRaffleById(b))!.status, "pending_fund");
  await assert.rejects(
    db.execute({ sql: "UPDATE fair_raffles SET deposit_sig = ? WHERE id = ?", args: [sig, b] }),
    /UNIQUE/i,
  );
});

// ── P2-H1: atomic claim / no double pay ──────────────────────────────────
async function openRaffleWithEntries(n = 3) {
  const id = await newRaffle();
  await markRaffleFunded({ id, depositSig: bs58.encode(crypto.getRandomValues(new Uint8Array(64))) });
  for (let i = 0; i < n; i++) await registerRaffleEntry(id, kp().publicKey.toBase58());
  return (await getFairRaffleById(id))!;
}
const entropy = async () => ({ slot: 1, blockhash: "11111111111111111111111111111111" });

test("P2-H1: only one of N concurrent status claims wins", async () => {
  const r = await openRaffleWithEntries(2);
  const results = await Promise.all(Array.from({ length: 8 }, () => claimRaffleTransition(r.id, "open", "drawing")));
  assert.equal(results.filter(Boolean).length, 1);
});
test("P2-H1: concurrent draws pay out exactly once", async () => {
  const r = await openRaffleWithEntries(3);
  let payouts = 0;
  const deps = {
    payoutEnabled: () => true,
    payout: async () => {
      payouts++;
      await new Promise((res) => setTimeout(res, 20));
      return { signature: "sig" + payouts };
    },
  };
  const out = await Promise.allSettled(
    Array.from({ length: 6 }, () => drawAndPayout(r, { entropy, seedTag: "t", deps })),
  );
  assert.equal(payouts, 1);
  assert.equal(out.filter((o) => o.status === "fulfilled").length, 1);
  for (const o of out) {
    if (o.status === "rejected") assert.ok(o.reason instanceof RaffleClaimError && o.reason.status === 409);
  }
  const after = (await getFairRaffleById(r.id))!;
  assert.equal(after.status, "drawn");
  assert.equal(after.payout_sig, "sig1");
});
test("P2-H1: a cancel claim blocks a draw (and vice versa)", async () => {
  const r = await openRaffleWithEntries(2);
  assert.equal(await claimRaffleTransition(r.id, "open", "cancelling"), true);
  await assert.rejects(drawAndPayout(r, { entropy, seedTag: "t", deps: { payoutEnabled: () => true, payout: async () => { throw new Error("must not pay"); } } }), RaffleClaimError);
});
test("P2-H1: failed payout leaves raffle drawn (no reopen / auto re-pay)", async () => {
  const r = await openRaffleWithEntries(2);
  const res = await drawAndPayout(r, {
    entropy, seedTag: "t",
    deps: { payoutEnabled: () => true, payout: async () => { throw new PayoutError("timeout", true, "x"); } },
  });
  assert.equal(res.payoutPending, true);
  assert.equal((await getFairRaffleById(r.id))!.status, "drawn");
});
test("P2-H1: failure before any payout releases the claim back to open", async () => {
  const r = await openRaffleWithEntries(2);
  await assert.rejects(drawAndPayout(r, { entropy: async () => { throw new Error("rpc down"); }, seedTag: "t" }));
  assert.equal((await getFairRaffleById(r.id))!.status, "open");
});
test("P2-H1: too few entries never claims", async () => {
  const r = await openRaffleWithEntries(1);
  await assert.rejects(drawAndPayout(r, { entropy, seedTag: "t" }), (e: unknown) => e instanceof RaffleClaimError && e.status === 400);
  assert.equal((await getFairRaffleById(r.id))!.status, "open");
});

// ── P2-H2 / shared wallet auth ───────────────────────────────────────────
test("P2-H2: valid creator signature verifies; binds action, resource, wallet, time", () => {
  const k = kp();
  const w = k.publicKey.toBase58();
  const now = Date.now();
  const proof = signWalletAuth("raffle-cancel", "raffle_abc", w, seed(k), now);
  assert.deepEqual(verifyWalletAuth({ action: "raffle-cancel", resource: "raffle_abc", proof, expectedWallet: w, nowMs: now }), { ok: true, wallet: w });
  assert.equal(verifyWalletAuth({ action: "raffle-draw", resource: "raffle_abc", proof, nowMs: now }).ok, false);
  assert.equal(verifyWalletAuth({ action: "raffle-cancel", resource: "raffle_xyz", proof, nowMs: now }).ok, false);
  const other = verifyWalletAuth({ action: "raffle-cancel", resource: "raffle_abc", proof, expectedWallet: kp().publicKey.toBase58(), nowMs: now });
  assert.equal(other.ok, false);
  assert.equal(!other.ok && other.status, 403);
});
test("P2-H2: stale (>5 min) or missing signatures rejected with 401", () => {
  const k = kp();
  const now = Date.now();
  const proof = signWalletAuth("raffle-fund", "r1", k.publicKey.toBase58(), seed(k), now - WALLET_AUTH_MAX_AGE_MS - 1);
  const r = verifyWalletAuth({ action: "raffle-fund", resource: "r1", proof, nowMs: now });
  assert.equal(!r.ok && r.status, 401);
  const m = verifyWalletAuth({ action: "raffle-fund", resource: "r1", proof: { wallet: k.publicKey.toBase58() } });
  assert.equal(!m.ok && m.status, 401);
});
test("P2-H2: a plain wallet string (old API) is no longer enough", () => {
  const forged = { wallet: CREATOR, timestamp: Date.now(), signature: bs58.encode(new Uint8Array(64)) };
  assert.equal(verifyWalletAuth({ action: "raffle-cancel", resource: "r", proof: forged }).ok, false);
});
test("P2-H2: proof read from headers or body.auth; message format is stable", () => {
  const k = kp();
  const p = signWalletAuth("a", "b", k.publicKey.toBase58(), seed(k));
  assert.deepEqual(walletAuthFromRequest(new Headers(walletAuthHeaders(p))), p);
  assert.deepEqual(walletAuthFromRequest(new Headers(), { auth: p }), p);
  assert.equal(walletAuthMessage("a", "b", "W", 1), "sol.new:auth:v1:a:b:W:1");
  const sig = ed25519.sign(new TextEncoder().encode(walletAuthMessage("a", "b", p.wallet, p.timestamp)), seed(k));
  assert.equal(bs58.encode(sig), p.signature);
});

// ── P2-H3: Bridge auth + email immutability ──────────────────────────────
test("P2-H3: Bridge routes require the wallet's signature", async () => {
  const k = kp();
  const w = k.publicKey.toBase58();
  const none = requireBridgeWallet(new Headers(), "bridge-kyc-get", undefined, w);
  assert.ok(!("wallet" in none) && (none as Response).status === 401);
  const wrongAction = requireBridgeWallet(new Headers(walletAuthHeaders(signWalletAuth("bridge-kyc-post", "self", w, seed(k)))), "bridge-kyc-get", undefined, w);
  assert.equal((wrongAction as Response).status, 401);
  const ok = requireBridgeWallet(new Headers(walletAuthHeaders(signWalletAuth("bridge-kyc-get", "self", w, seed(k)))), "bridge-kyc-get", undefined, w);
  assert.deepEqual(ok, { wallet: w });
  const otherWallet = requireBridgeWallet(new Headers(walletAuthHeaders(signWalletAuth("bridge-kyc-get", "self", w, seed(k)))), "bridge-kyc-get", undefined, kp().publicKey.toBase58());
  assert.equal((otherWallet as Response).status, 403);
});
test("P2-H3: an existing Bridge customer's email is never overwritten", async () => {
  await ready();
  const w = kp().publicKey.toBase58();
  await upsertBridgeCustomer({ wallet: w, email: "owner@example.com", kycStatus: "pending" });
  await upsertBridgeCustomer({ wallet: w, email: "attacker@example.com", kycStatus: "approved" });
  const row = await getBridgeCustomerByWallet(w);
  assert.equal(row!.email, "owner@example.com");
});

// ── P2-H4: webhooks fail closed ──────────────────────────────────────────
test("P2-H4: Bridge webhook returns 503 without BRIDGE_WEBHOOK_PUBLIC_KEY", async () => {
  delete process.env.BRIDGE_WEBHOOK_PUBLIC_KEY;
  const req = new NextRequest("https://sol.new/api/bridge/webhook", { method: "POST", body: JSON.stringify({ event_category: "transfer" }) });
  const res = await bridgeWebhookPOST(req);
  assert.equal(res.status, 503);
  assert.equal(verifyBridgeWebhookSignature("t=1,v0=abc", "{}"), false);
});
test("P2-H4: Bridge webhook rejects unsigned events when the key is set", async () => {
  process.env.BRIDGE_WEBHOOK_PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE\n-----END PUBLIC KEY-----";
  try {
    const req = new NextRequest("https://sol.new/api/bridge/webhook", { method: "POST", body: "{}" });
    assert.equal((await bridgeWebhookPOST(req)).status, 401);
  } finally {
    delete process.env.BRIDGE_WEBHOOK_PUBLIC_KEY;
  }
});
test("P2-H4: Orynth webhook returns 503 without secret, 401 on bad HMAC", async () => {
  delete process.env.ORYNTH_WEBHOOK_SECRET;
  const mk = () => new NextRequest("https://sol.new/api/orynth/webhook", { method: "POST", body: "{}", headers: { "x-orynth-signature": "deadbeef" } });
  assert.equal((await orynthWebhookPOST(mk())).status, 503);
  assert.equal(verifyOrynthWebhook("{}", "deadbeef"), false);
  process.env.ORYNTH_WEBHOOK_SECRET = "s3cret";
  try {
    assert.equal((await orynthWebhookPOST(mk())).status, 401);
    const { createHmac } = await import("node:crypto");
    assert.equal(verifyOrynthWebhook("{}", createHmac("sha256", "s3cret").update("{}").digest("hex")), true);
  } finally {
    delete process.env.ORYNTH_WEBHOOK_SECRET;
  }
});

// ── P2-H5: POAP ──────────────────────────────────────────────────────────
async function newDrop(maxClaims: number | null) {
  await ready();
  const code = `t${Math.random().toString(36).slice(2, 10)}`;
  await db.execute({
    sql: "INSERT INTO poap_drops (code, title, issuer, max_claims) VALUES (?, 'x', ?, ?)",
    args: [code, CREATOR, maxClaims],
  });
  return code;
}
const resv = (code: string, wallet: string) => reservePoapClaim(db, { code, wallet, lat: null, lng: null, accuracyM: null });

test("P2-H5: max_claims enforced atomically under concurrency", async () => {
  const code = await newDrop(2);
  const res = await Promise.all(Array.from({ length: 6 }, () => resv(code, kp().publicKey.toBase58())));
  assert.equal(res.filter((r) => r === "reserved").length, 2);
  assert.equal(res.filter((r) => r === "full").length, 4);
  const c = await db.execute({ sql: "SELECT claim_count, (SELECT COUNT(*) FROM poap_claims WHERE drop_code = ?) AS n FROM poap_drops WHERE code = ?", args: [code, code] });
  assert.equal(Number(c.rows[0]!.claim_count), 2);
  assert.equal(Number(c.rows[0]!.n), 2);
});
test("P2-H5: one reservation per wallet; mint lock is exclusive", async () => {
  const code = await newDrop(null);
  const w = kp().publicKey.toBase58();
  const res = await Promise.all([resv(code, w), resv(code, w), resv(code, w)]);
  assert.deepEqual(res.sort(), ["already", "already", "reserved"]);
  assert.equal(await lockPoapMint(db, code, w), false); // reservation holds the lock
  await releasePoapMint(db, code, w);
  const locks = await Promise.all([lockPoapMint(db, code, w), lockPoapMint(db, code, w)]);
  assert.equal(locks.filter(Boolean).length, 1);
  await finishPoapMint(db, code, w, { assetId: "a", signature: "s", metadataUri: "u" });
  await releasePoapMint(db, code, w);
  assert.equal(await lockPoapMint(db, code, w), false); // already minted
  assert.equal(await resv("nope0000", w), "missing");
});
const geoDrop: PoapDrop = {
  code: "abcd", title: "t", description: null, imageUrl: null, location: null, issuer: CREATOR,
  maxClaims: null, claimCount: 0, startsAt: null, endsAt: null, geoLat: -37.81, geoLng: 144.96,
  geoRadiusM: 200, createdAt: "",
};
test("P2-H5: public drop hides the geo-lock center but keeps geoLocked", () => {
  const p = publicDrop(geoDrop);
  assert.equal(p.geoLat, null);
  assert.equal(p.geoLng, null);
  assert.equal(p.geoLocked, true);
  assert.equal(isGeoLocked(p), true);
  assert.ok(!JSON.stringify(publicGeoSummary(geoDrop)).includes("144.96"));
  const far = checkGeoLock(geoDrop, -37.9, 145.1);
  assert.equal(far.ok, false);
  assert.ok(!("distanceM" in far) && !/\d+m away/.test((far as { reason: string }).reason));
});
test("P2-H5: canonical origin never comes from request headers", () => {
  assert.equal(canonicalSiteOrigin(undefined), "https://sol.new");
  assert.equal(canonicalSiteOrigin("http://evil.example"), "https://sol.new");
  assert.equal(canonicalSiteOrigin("https://sol.new/"), "https://sol.new");
  assert.equal(canonicalSiteOrigin("not a url"), "https://sol.new");
});
test("P2-H5: POAP image fetch blocks SSRF (private hosts + redirects)", async () => {
  let calls = 0;
  const fetchImpl = (async (url: string) => {
    calls++;
    if (url.startsWith("https://img.example.com/r")) {
      return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } });
    }
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });
  }) as unknown as typeof fetch;
  assert.equal(await safeFetchBytes("https://127.0.0.1/a.png", { fetchImpl }), null);
  assert.equal(await safeFetchBytes("http://img.example.com/a.png", { fetchImpl }), null);
  assert.equal(calls, 0);
  assert.equal(await safeFetchBytes("https://img.example.com/r", { fetchImpl }), null);
  const ok = await safeFetchBytes("https://img.example.com/a.png", { fetchImpl });
  assert.equal(ok?.contentType, "image/png");
  assert.equal(await safeFetchBytes("https://img.example.com/a.png", { fetchImpl, maxBytes: 2 }), null);
});

// ── P2-H6: legacy passkey wallets ────────────────────────────────────────
test("P2-H6: legacy wallets flagged and their credential ids scrubbed", () => {
  assert.equal(isLegacyInsecure("rawid-legacy"), true);
  assert.equal(isLegacyInsecure("prf-v1"), false);
  assert.equal(isLegacyInsecure(undefined), false);
  const out = scrubLegacyWalletRecords([
    { pubkey: "A", credentialId: "secret-ish", derivation: "rawid-legacy" },
    { pubkey: "B", credentialId: "keep", derivation: "prf-v1" },
  ]);
  assert.equal(out[0]!.credentialId, "");
  assert.equal(out[1]!.credentialId, "keep");
  assert.equal(new LegacyWalletError().name, "LegacyWalletError");
});
test("P2-H6: sweep plan moves every token then all SOL", () => {
  assert.deepEqual(planSweepChunks([1, 2, 3, 4, 5, 6, 7, 8, 9], 4), [[1, 2, 3, 4], [5, 6, 7, 8], [9]]);
  assert.equal(solSweepLamports(1_000_000), 995_000);
  assert.equal(solSweepLamports(4_000), 0);
  const from = kp().publicKey;
  const to = kp().publicKey;
  const ixs = buildTokenSweepIxs(from, to, [
    { pubkey: kp().publicKey.toBase58(), mint: kp().publicKey.toBase58(), amount: "5", decimals: 0, programId: TOKEN_PROGRAM_ID.toBase58() },
    { pubkey: kp().publicKey.toBase58(), mint: kp().publicKey.toBase58(), amount: "0", decimals: 0, programId: TOKEN_PROGRAM_ID.toBase58() },
    { pubkey: kp().publicKey.toBase58(), mint: kp().publicKey.toBase58(), amount: "7", decimals: 2, programId: TOKEN_2022_PROGRAM_ID.toBase58() },
  ]);
  // classic w/ balance: ata+transfer+close; classic empty: close; 2022: ata+transfer
  assert.equal(ixs.length, 6);
  assert.ok(ixs.every((ix) => ix.keys.some((k) => k.pubkey.equals(from) && k.isSigner)));
  assert.ok(new PublicKey(to).equals(to));
});
