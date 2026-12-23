import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, SystemInstruction, SystemProgram, Transaction } from "@solana/web3.js";
import {
  FAIR_LAUNCH_FEE_MIN_LAMPORTS,
  FAIR_LAUNCH_FEE_RECIPIENT,
  fairLaunchFeeLamports,
} from "@/lib/fair-launch-fee";
import {
  FLAT_LAUNCH_FEE_MAX_LAMPORTS,
  FLAT_LAUNCH_FEE_MIN_LAMPORTS,
  FLAT_LAUNCH_FEE_RECIPIENT,
  FLAT_LAUNCH_FEE_USD,
  buildFlatLaunchFeeInstruction,
  flatLaunchFeeInsufficientMessage,
  flatLaunchFeeLamports,
  flatLaunchFeeRequiredBalance,
} from "@/lib/flat-launch-fee";
import { buildCreateTokenInstructions, validateCreateInput } from "@/lib/create-token/token";
import { verifyCreateTx } from "@/lib/verify-tx";

test("$1 Flat fee uses the same $1 quoting, treasury and floor as the Fair fee", () => {
  assert.equal(FLAT_LAUNCH_FEE_USD, 1);
  assert.equal(FLAT_LAUNCH_FEE_RECIPIENT, FAIR_LAUNCH_FEE_RECIPIENT);
  assert.equal(FLAT_LAUNCH_FEE_MIN_LAMPORTS, FAIR_LAUNCH_FEE_MIN_LAMPORTS);
  for (const p of [57.69, 100, 3, 250, null, undefined, 0, -1, NaN]) {
    assert.equal(flatLaunchFeeLamports(p as number), fairLaunchFeeLamports(p as number));
    assert.ok(flatLaunchFeeLamports(p as number) >= FLAT_LAUNCH_FEE_MIN_LAMPORTS);
  }
  assert.equal(flatLaunchFeeLamports(100), 10_000_000);
  assert.ok(flatLaunchFeeLamports(3) < FLAT_LAUNCH_FEE_MAX_LAMPORTS);
});

test("fee instruction is one SystemProgram transfer creator -> treasury for the quoted lamports", () => {
  const owner = Keypair.generate().publicKey;
  const ix = buildFlatLaunchFeeInstruction(owner, 8_123_456);
  assert.ok(ix.programId.equals(SystemProgram.programId));
  const t = SystemInstruction.decodeTransfer(ix);
  assert.ok(t.fromPubkey.equals(owner));
  assert.equal(t.toPubkey.toBase58(), FLAT_LAUNCH_FEE_RECIPIENT);
  assert.equal(Number(t.lamports), 8_123_456);
  const from = ix.keys.find((k) => k.pubkey.equals(owner))!;
  assert.ok(from.isSigner && from.isWritable, "creator must sign and be writable for the fee");
  assert.throws(() => buildFlatLaunchFeeInstruction(owner, 0));
  assert.throws(() => buildFlatLaunchFeeInstruction(owner, 1.5));
});

test("Flat launch tx with the atomic fee: dev pays fees, creator signs, verifier accepts; without fee it is rejected", () => {
  const dev = Keypair.generate();
  const owner = Keypair.generate();
  const mint = Keypair.generate();
  const r = validateCreateInput({ name: "Flat", symbol: "FLAT", imageUrl: "https://gateway.irys.xyz/x", supply: "1000000000", decimals: 6 });
  assert.ok(r.ok);
  if (!r.ok) return;
  const fee = flatLaunchFeeLamports(150);
  const ixs = buildCreateTokenInstructions({ payer: dev.publicKey, owner: owner.publicKey, mint: mint.publicKey, input: r.value, rawAmount: r.rawAmount, metadataUri: "https://gateway.irys.xyz/x", mintRentLamports: 1_461_600 });
  const bh = { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 };
  const paid = new Transaction({ feePayer: dev.publicKey, ...bh }).add(...ixs, buildFlatLaunchFeeInstruction(owner.publicKey, fee));
  paid.partialSign(dev, mint);
  const parsed = Transaction.from(paid.serialize({ requireAllSignatures: false, verifySignatures: false }));
  assert.ok(parsed.feePayer!.equals(dev.publicKey));
  verifyCreateTx(parsed, { user: owner.publicKey, mint: mint.publicKey, feeLamports: fee });
  // dev + mint signatures survive adding the fee (fee only adds the creator as a writable signer)
  assert.ok(parsed.signatures.find((s) => s.publicKey.equals(owner.publicKey)));

  const unpaid = new Transaction({ feePayer: dev.publicKey, ...bh }).add(...ixs);
  assert.throws(() => verifyCreateTx(unpaid, { user: owner.publicKey, mint: mint.publicKey }), /missing the .1 Flat launch fee/);
});

test("insufficient balance message is clear and shows the amounts", () => {
  const msg = flatLaunchFeeInsufficientMessage(8_000_000, 2_000_000);
  assert.match(msg, /Not enough SOL for the .1 Flat launch fee/);
  assert.match(msg, /0\.009 SOL/);
  assert.match(msg, /0\.002 SOL/);
  assert.equal(flatLaunchFeeRequiredBalance(8_000_000), 9_000_000);
});

