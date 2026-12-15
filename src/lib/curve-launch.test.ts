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
import { DBC_INIT_SPL_POOL_DISC, DBC_PARTNER_CONFIG_MAINNET, DBC_PROGRAM_ID, verifyCurveTx } from "./curve-launch";
import { METADATA_PROGRAM_ID, WSOL_MINT_ADDRESS } from "./verify-tx";

const user = Keypair.generate().publicKey;
const mint = Keypair.generate();
const pool = Keypair.generate().publicKey;
const rnd = () => Keypair.generate().publicKey;

function dbcIx(o: { config?: PublicKey; creator?: PublicKey; payer?: PublicKey; mint?: PublicKey; quote?: PublicKey; pool?: PublicKey; disc?: string } = {}) {
  const data = new Uint8Array(62);
  const disc = o.disc ?? DBC_INIT_SPL_POOL_DISC;
  for (let i = 0; i < 8; i++) data[i] = parseInt(disc.slice(i * 2, i * 2 + 2), 16);
  const keys = [
    o.config ?? DBC_PARTNER_CONFIG_MAINNET, rnd(), o.creator ?? user, o.mint ?? mint.publicKey, o.quote ?? WSOL_MINT_ADDRESS,
    o.pool ?? pool, rnd(), rnd(), rnd(), METADATA_PROGRAM_ID, o.payer ?? user, TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID,
    SystemProgram.programId, rnd(), DBC_PROGRAM_ID,
  ].map((pubkey, i) => ({ pubkey, isSigner: i === 2 || i === 3 || i === 10, isWritable: [3, 5, 6, 7, 8, 10].includes(i) }));
  return new TransactionInstruction({ programId: DBC_PROGRAM_ID, keys, data: Buffer.from(data) });
}

function txWith(...ixs: TransactionInstruction[]) {
  const tx = new Transaction({ feePayer: user, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }), ...ixs);
  return tx;
}
const expect = { user, mint: mint.publicKey, pool, config: DBC_PARTNER_CONFIG_MAINNET };

test("accepts the launch tx the server builds", () => {
  verifyCurveTx(txWith(dbcIx()), expect);
});

test("blocks a different partner config", () => {
  assert.throws(() => verifyCurveTx(txWith(dbcIx({ config: rnd() })), expect), /different launch config/);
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
  const tx = new Transaction({ feePayer: user, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000_000_000 }), dbcIx());
  assert.throws(() => verifyCurveTx(tx, expect), /priority fee/);
});

test("mainnet: SDK-built launch tx verifies and simulates", { skip: process.env.CURVE_SIM !== "1" }, async () => {
  const { buildCurveLaunchTx } = await import("./curve-launch-server");
  const conn = new Connection(process.env.CURVE_SIM_RPC || "https://solana.publicnode.com", "confirmed");
  // Any funded wallet works as a stand-in creator for simulation (sigVerify off, nothing sent).
  const creator = new PublicKey(process.env.CURVE_SIM_CREATOR || "Deqi6CBfo2FR2XVZXxSwmcjELy1JdbAXWDNFPzDAbtxW");
  const m = Keypair.generate();
  const built = await buildCurveLaunchTx({
    connection: conn, config: DBC_PARTNER_CONFIG_MAINNET, mint: m, creator, name: "Curve Test", symbol: "CTEST", uri: "https://gateway.irys.xyz/test",
  });
  verifyCurveTx(built.tx, { user: creator, mint: m.publicKey, pool: built.pool });
  const before = await conn.getBalance(creator);
  const sim = await conn.simulateTransaction(new VersionedTransaction(built.tx.compileMessage()), {
    sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [creator.toBase58()] },
  });
  assert.equal(sim.value.err, null, JSON.stringify(sim.value.logs?.slice(-5)));
  const spend = before - (sim.value.accounts?.[0]?.lamports ?? 0);
  console.log(`curve launch simulated: pool ${built.pool.toBase58()}, creator spend ${(spend / 1e9).toFixed(6)} SOL`);
  assert.ok(spend > 0 && spend < 30_000_000);
});
