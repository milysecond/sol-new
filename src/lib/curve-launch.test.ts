/**
 * /curve: verifyCurveTx unit tests (offline). CURVE_SIM=1 also builds a real
 * launch tx with the Meteora SDK against mainnet and simulates it (nothing sent).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  CURVE_CREATOR_FEE_SHARE_PCT,
  CURVE_GRADUATION_SOL,
  CURVE_LAUNCH_SOL,
  CURVE_MAX_SPEND_LAMPORTS,
  CURVE_SPONSOR,
  DBC_INIT_SPL_POOL_DISC,
  DBC_PARTNER_CONFIG_MAINNET,
  DBC_PARTNER_CONFIG_MAINNET_V1,
  DBC_PARTNER_CONFIG_MAINNET_V2,
  DBC_PROGRAM_ID,
  verifyCurveTx,
} from "./curve-launch";
import { METADATA_PROGRAM_ID, WSOL_MINT_ADDRESS } from "./verify-tx";

const user = Keypair.generate().publicKey;
const sponsor = CURVE_SPONSOR;
const mint = Keypair.generate();
const pool = Keypair.generate().publicKey;
const rnd = () => Keypair.generate().publicKey;

function dbcIx(o: { config?: PublicKey; creator?: PublicKey; payer?: PublicKey; mint?: PublicKey; quote?: PublicKey; pool?: PublicKey; disc?: string; creatorWritable?: boolean } = {}) {
  const data = new Uint8Array(62);
  const disc = o.disc ?? DBC_INIT_SPL_POOL_DISC;
  for (let i = 0; i < 8; i++) data[i] = parseInt(disc.slice(i * 2, i * 2 + 2), 16);
  const keys = [
    o.config ?? DBC_PARTNER_CONFIG_MAINNET, rnd(), o.creator ?? user, o.mint ?? mint.publicKey, o.quote ?? WSOL_MINT_ADDRESS,
    o.pool ?? pool, rnd(), rnd(), rnd(), METADATA_PROGRAM_ID, o.payer ?? sponsor, TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID,
    SystemProgram.programId, rnd(), DBC_PROGRAM_ID,
  ].map((pubkey, i) => ({
    pubkey,
    isSigner: i === 2 || i === 3 || i === 10,
    isWritable: [3, 5, 6, 7, 8, 10].includes(i) || (i === 2 && !!o.creatorWritable),
  }));
  return new TransactionInstruction({ programId: DBC_PROGRAM_ID, keys, data: Buffer.from(data) });
}

function txWith(...ixs: TransactionInstruction[]) {
  const tx = new Transaction({ feePayer: sponsor, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }), ...ixs);
  return tx;
}
const expect = { user, mint: mint.publicKey, pool, config: DBC_PARTNER_CONFIG_MAINNET };

test("accepts the launch tx the server builds", () => {
  verifyCurveTx(txWith(dbcIx()), expect);
});

test("active mainnet config is v3 with locked-in constants", () => {
  assert.equal(DBC_PARTNER_CONFIG_MAINNET.toBase58(), "7p11CRFdqEWodJxkG9AJguy9fFPpoWYpcnL1jRG2Qpoz");
  assert.equal(CURVE_GRADUATION_SOL, 42.069);
  assert.equal(CURVE_CREATOR_FEE_SHARE_PCT, 0);
});

test("blocks a different partner config, including retired v1 and v2 configs", () => {
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ config: rnd() })), expect), /different launch config/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ config: DBC_PARTNER_CONFIG_MAINNET_V1 })), expect), /different launch config/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ config: DBC_PARTNER_CONFIG_MAINNET_V2 })), expect), /different launch config/);
});

test("sponsored: creator pays nothing", () => {
  assert.equal(CURVE_LAUNCH_SOL, 0);
  // creator made writable (could be debited) is refused
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ creatorWritable: true })), expect), /spend from your wallet/);
  // user as fee payer is refused (the launch must be sponsored)
  const t = txWith(dbcIx());
  t.feePayer = user;
  assert.throws(() => verifyCurveTx(t, expect), /fee payer/);
  // user as rent payer is refused
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ payer: user })), expect), /paid for by sol.new/);
  // a different sponsor than the one the client expects is refused
  const fake = rnd();
  const t2 = txWith(dbcIx({ payer: fake }));
  t2.feePayer = fake;
  assert.throws(() => verifyCurveTx(t2, expect), /fee payer/);
});

test("blocks an extra signer", () => {
  const extra = rnd();
  const ix = dbcIx();
  ix.keys.push({ pubkey: extra, isSigner: true, isWritable: false });
  assert.throws(() => verifyCurveTx(txWith(ix), expect), /signatures from accounts other than/);
});

test("blocks someone else as payer / creator", () => {
  const other = rnd();
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ payer: other })), expect), /Blocked unsafe transaction/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ creator: other })), expect), /Blocked unsafe transaction/);
  const t = txWith(dbcIx());
  t.feePayer = other;
  assert.throws(() => verifyCurveTx(t, expect), /fee payer/);
});

test("blocks a smuggled SOL transfer", () => {
  const drain = SystemProgram.transfer({ fromPubkey: user, toPubkey: rnd(), lamports: 1_000_000_000 });
  const drainSponsor = SystemProgram.transfer({ fromPubkey: sponsor, toPubkey: rnd(), lamports: 1_000_000_000 });
  assert.throws(() => verifyCurveTx(txWith(dbcIx(), drainSponsor), expect), /program that a curve launch never uses/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx(), drain), expect), /program that a curve launch never uses/);
});

test("blocks wrong mint, pool, quote or instruction", () => {
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ mint: rnd() })), expect), /different token/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ pool: rnd() })), expect), /pool address/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ quote: rnd() })), expect), /not priced in SOL/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ disc: "0000000000000000" })), expect), /never uses/);
  assert.throws(() => verifyCurveTx(txWith(dbcIx(), dbcIx()), expect), /exactly one/);
});

test("blocks an extreme priority fee", () => {
  const tx = new Transaction({ feePayer: sponsor, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000_000_000 }), dbcIx());
  assert.throws(() => verifyCurveTx(tx, expect), /priority fee/);
});

test("mainnet: sponsored launch tx on config v3 verifies and simulates", { skip: process.env.CURVE_SIM !== "1" }, async () => {
  const { buildCurveLaunchTx } = await import("./curve-launch-server");
  const conn = new Connection(process.env.CURVE_SIM_RPC || "https://solana.publicnode.com", "confirmed");
  // Creator: a fresh empty wallet — it pays nothing (sigVerify off, nothing sent).
  const creator = Keypair.generate().publicKey;
  // CURVE_SIM_SPONSOR: a funded stand-in when the real sponsor is below one launch's rent.
  const payer = new PublicKey(process.env.CURVE_SIM_SPONSOR || CURVE_SPONSOR);
  const m = Keypair.generate();
  const built = await buildCurveLaunchTx({
    connection: conn, config: DBC_PARTNER_CONFIG_MAINNET, mint: m, creator, payer,
    name: "Curve Test", symbol: "CTEST", uri: "https://gateway.irys.xyz/test",
  });
  verifyCurveTx(built.tx, { user: creator, mint: m.publicKey, pool: built.pool, sponsor: payer });
  const before = await conn.getBalance(payer);
  const sim = await conn.simulateTransaction(new VersionedTransaction(built.tx.compileMessage()), {
    sigVerify: false, replaceRecentBlockhash: true,
    accounts: { encoding: "base64", addresses: [payer.toBase58(), creator.toBase58()] },
  });
  assert.equal(sim.value.err, null, JSON.stringify(sim.value.logs?.slice(-5)));
  const spend = before - (sim.value.accounts?.[0]?.lamports ?? 0);
  const creatorAfter = sim.value.accounts?.[1]?.lamports ?? 0;
  console.log(`sponsored curve launch simulated: pool ${built.pool.toBase58()}, sponsor spend ${(spend / 1e9).toFixed(6)} SOL, creator balance after ${creatorAfter}`);
  assert.equal(creatorAfter, 0);
  assert.ok(spend > 0 && spend <= CURVE_MAX_SPEND_LAMPORTS);
});
