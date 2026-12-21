/** Offline tests for the $1 Fair launch fee: pricing, payment verification, replay rules. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import {
  FAIR_LAUNCH_FEE_FALLBACK_SOL_USD,
  FAIR_LAUNCH_FEE_MIN_LAMPORTS,
  FAIR_LAUNCH_FEE_RECIPIENT,
  fairLaunchFeeLamports,
  fairLaunchFeeMinAcceptedLamports,
  fetchFairFeeSolUsd,
} from "@/lib/fair-launch-fee";
import { createClient } from "@libsql/client";
import {
  checkFairFeePayment,
  FAIR_LAUNCH_FEE_PAYMENTS_TABLE_SQL,
  isValidSignature,
  type FairFeeTxView,
} from "@/lib/fair-launch-fee-server";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const SYSTEM = "11111111111111111111111111111111";

describe("fair $1 fee pricing", () => {
  it("converts $1 to lamports rounded up at the live price", () => {
    assert.equal(fairLaunchFeeLamports(57.69), Math.ceil((1 / 57.69) * 1e9));
    assert.equal(fairLaunchFeeLamports(100), 10_000_000);
    assert.equal(fairLaunchFeeLamports(3), 333_333_334);
  });

  it("never falls back to 0 / free when the price is missing or invalid", () => {
    for (const bad of [null, undefined, 0, -5, NaN, Infinity]) {
      const l = fairLaunchFeeLamports(bad as number | null | undefined);
      assert.ok(l >= FAIR_LAUNCH_FEE_MIN_LAMPORTS, String(bad));
      assert.equal(l, Math.ceil((1 / FAIR_LAUNCH_FEE_FALLBACK_SOL_USD) * 1e9));
    }
  });

  it("uses the fallback price when the price API fails", async () => {
    const failing = async () => {
      throw new Error("down");
    };
    const p = await fetchFairFeeSolUsd(failing as never);
    assert.equal(p.source, "fallback");
    assert.ok(fairLaunchFeeLamports(p.solUsd) > 0);

    const bad = async () => new Response("{}", { status: 500 });
    assert.equal((await fetchFairFeeSolUsd(bad as never)).source, "fallback");

    const zero = async () => new Response(JSON.stringify({ [SOL_MINT]: { usdPrice: 0 } }), { status: 200 });
    assert.equal((await fetchFairFeeSolUsd(zero as never)).source, "fallback");

    const live = async () => new Response(JSON.stringify({ [SOL_MINT]: { usdPrice: 57.5 } }), { status: 200 });
    const ok = await fetchFairFeeSolUsd(live as never);
    assert.deepEqual(ok, { solUsd: 57.5, source: "jupiter" });
  });

  it("accepts a small tolerance for price drift but not big underpayment", () => {
    const full = fairLaunchFeeLamports(50);
    const min = fairLaunchFeeMinAcceptedLamports(50);
    assert.ok(min < full && min >= full * 0.94);
  });
});

function mkTx(opts: {
  creator: string;
  from?: string;
  to?: string;
  lamports?: number;
  signer?: boolean;
  err?: unknown;
  blockTime?: number;
  recipientDelta?: number;
  noTransfer?: boolean;
}): FairFeeTxView {
  const from = opts.from ?? opts.creator;
  const to = opts.to ?? FAIR_LAUNCH_FEE_RECIPIENT;
  const lamports = opts.lamports ?? 20_000_000;
  const delta = opts.recipientDelta ?? lamports;
  return {
    blockTime: opts.blockTime ?? 1_000_000,
    meta: {
      err: opts.err ?? null,
      preBalances: [1e9, 5e8, 1],
      postBalances: [1e9 - lamports - 5000, 5e8 + delta, 1],
    },
    transaction: {
      message: {
        accountKeys: [
          { pubkey: opts.creator, signer: opts.signer ?? true },
          { pubkey: FAIR_LAUNCH_FEE_RECIPIENT, signer: false },
          { pubkey: SYSTEM, signer: false },
        ],
        instructions: opts.noTransfer
          ? []
          : [{ programId: SYSTEM, program: "system", parsed: { type: "transfer", info: { source: from, destination: to, lamports } } }],
      },
    },
  };
}

describe("fair $1 fee payment verification", () => {
  const creator = Keypair.generate().publicKey.toBase58();
  const other = Keypair.generate().publicKey.toBase58();
  const minLamports = fairLaunchFeeMinAcceptedLamports(50);
  const base = { creator, minLamports, nowSec: 1_000_100 };

  it("accepts a valid payment from the creator to the fee treasury", () => {
    const r = checkFairFeePayment({ ...base, tx: mkTx({ creator }) });
    assert.equal(r.ok, true);
    assert.equal(r.paidLamports, 20_000_000);
  });

  it("rejects a missing / unconfirmed payment", () => {
    assert.equal(checkFairFeePayment({ ...base, tx: null }).code, "fee_not_found");
  });

  it("rejects a failed payment", () => {
    assert.equal(checkFairFeePayment({ ...base, tx: mkTx({ creator, err: { InstructionError: [] } }) }).code, "fee_failed");
  });

  it("rejects payment to the wrong recipient", () => {
    const r = checkFairFeePayment({ ...base, tx: mkTx({ creator, to: other }) });
    assert.equal(r.ok, false);
    assert.equal(r.code, "fee_wrong_recipient");
  });

  it("rejects a payment sent by someone other than the creator", () => {
    const r = checkFairFeePayment({ ...base, tx: mkTx({ creator, from: other }) });
    assert.equal(r.ok, false);
  });

  it("rejects when the creator did not sign", () => {
    assert.equal(checkFairFeePayment({ ...base, tx: mkTx({ creator, signer: false }) }).code, "fee_wrong_payer");
  });

  it("rejects underpayment", () => {
    const r = checkFairFeePayment({ ...base, tx: mkTx({ creator, lamports: 1_000_000 }) });
    assert.equal(r.code, "fee_underpaid");
  });

  it("rejects when the treasury balance did not actually increase", () => {
    const r = checkFairFeePayment({ ...base, tx: mkTx({ creator, recipientDelta: 0 }) });
    assert.equal(r.ok, false);
  });

  it("rejects a tx with no transfer at all", () => {
    assert.equal(checkFairFeePayment({ ...base, tx: mkTx({ creator, noTransfer: true }) }).ok, false);
  });

  it("rejects stale payments", () => {
    const r = checkFairFeePayment({ ...base, tx: mkTx({ creator, blockTime: 1_000_100 - 3 * 3600 }) });
    assert.equal(r.code, "fee_expired");
  });

  it("validates signature format", () => {
    assert.equal(isValidSignature(bs58.encode(new Uint8Array(64).fill(7))), true);
    assert.equal(isValidSignature(""), false);
    assert.equal(isValidSignature(undefined), false);
    assert.equal(isValidSignature("not-a-sig"), false);
    assert.equal(isValidSignature(creator), false);
  });
});

describe("fair $1 fee replay protection", () => {
  it("a payment signature can be reserved only once; released only while reserved", async () => {
    const d = createClient({ url: ":memory:" });
    await d.execute(FAIR_LAUNCH_FEE_PAYMENTS_TABLE_SQL);
    const ins = (sig: string, creator: string) =>
      d.execute({
        sql: "INSERT INTO fair_launch_fee_payments (signature, creator, network, lamports, status, created_at) VALUES (?, ?, ?, ?, 'reserved', ?)",
        args: [sig, creator, "mainnet", 20_000_000, 1],
      });
    await ins("sigA", "creator1");
    await assert.rejects(() => ins("sigA", "creator1"), /UNIQUE|constraint/i);
    await assert.rejects(() => ins("sigA", "creator2"), /UNIQUE|constraint/i);

    // Used payments stay blocked.
    await d.execute({ sql: "UPDATE fair_launch_fee_payments SET status = 'used', mint = 'm' WHERE signature = ?", args: ["sigA"] });
    await d.execute({ sql: "DELETE FROM fair_launch_fee_payments WHERE signature = ? AND status = 'reserved'", args: ["sigA"] });
    await assert.rejects(() => ins("sigA", "creator1"), /UNIQUE|constraint/i);

    // A reservation released after a failed (nothing landed) launch can be retried.
    await ins("sigB", "creator1");
    await d.execute({ sql: "DELETE FROM fair_launch_fee_payments WHERE signature = ? AND status = 'reserved'", args: ["sigB"] });
    await ins("sigB", "creator1");
  });
});
