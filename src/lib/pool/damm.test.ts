/**
 * Meteora DAMM v2 pool creator tests. Run: npm run test:pool
 * POOL_SIM=1 (+ SIM_RPC) also builds a real pool tx and simulates it on mainnet
 * (no signatures checked, nothing sent).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import {
  CP_AMM_PROGRAM_ID,
  CpAmm,
  CollectFeeMode,
  MIN_SQRT_PRICE,
  MAX_SQRT_PRICE,
  deriveCustomizablePoolAddress,
  getPriceFromSqrtPrice,
} from "@meteora-ag/cp-amm-sdk";
import {
  DAMM_V2_PROGRAM_ID,
  QUOTES,
  USDC_MINT,
  WSOL_MINT,
  balanceError,
  deriveCustomizablePool,
  formatRaw,
  initialPrice,
  impliedFdv,
  jupiterBuyUrl,
  meteoraPoolUrl,
  parseUiAmount,
  pctOf,
  validatePoolInput,
} from "./damm";
import { assembleDammV2PoolTx, buildDammV2PoolTx, simErrorMessage } from "./build";

const OWNER = "DavfnfSW2vJdEd7CghDThAJ1mB3vUpsYAWajUsEigpPp"; // a mainnet SHDW holder with SOL (sim payer only)
const MINT = "SHDWyBxihqiCj6YekG2GUr7wqKLeLAMK1gHZck9pL6y"; // GenesysGo SHDW (9 dp)
const B = (n: number | string) => BigInt(n);

test("program id matches the SDK", () => {
  assert.equal(CP_AMM_PROGRAM_ID.toBase58(), DAMM_V2_PROGRAM_ID);
});

test("parseUiAmount / formatRaw round trip", () => {
  assert.equal(parseUiAmount("1,000,000,000", 6), B("1000000000000000"));
  assert.equal(parseUiAmount("0.5", 9), B(500000000));
  assert.equal(parseUiAmount(".25", 2), B(25));
  assert.equal(parseUiAmount("1.1234567", 6), null);
  assert.equal(parseUiAmount("-1", 6), null);
  assert.equal(parseUiAmount("abc", 6), null);
  assert.equal(formatRaw(B(1500000000), 9), "1.5");
  assert.equal(formatRaw(B(1), 6), "0.000001");
  assert.equal(formatRaw(B(100), 0), "100");
  assert.equal(pctOf(B(1000), 10), B(100));
  assert.equal(pctOf(B(1000), 100), B(1000));
});

test("validatePoolInput", () => {
  const ok = validatePoolInput({ owner: OWNER, baseMint: MINT, quote: "SOL", baseAmount: "100000000", quoteAmount: "1", feeBps: 100 }, 6);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.baseRaw, B("100000000000000"));
    assert.equal(ok.quoteRaw, B(1000000000));
    assert.equal(ok.value.lockLiquidity, false);
  }
  const bad = (b: Record<string, unknown>) => {
    const r = validatePoolInput({ owner: OWNER, baseMint: MINT, quote: "SOL", baseAmount: "1", quoteAmount: "1", feeBps: 100, ...b }, 6);
    assert.equal(r.ok, false);
  };
  bad({ owner: "nope" });
  bad({ baseMint: WSOL_MINT });
  bad({ baseMint: USDC_MINT, quote: "USDC" });
  bad({ quote: "BONK" });
  bad({ feeBps: 33 });
  bad({ baseAmount: "0" });
  bad({ quoteAmount: "0.001" }); // below 0.01 SOL minimum
  bad({ quote: "USDC", quoteAmount: "0.5" }); // below 1 USDC
  bad({ baseAmount: "1.0000001" }); // too many decimals
});

test("balanceError", () => {
  const base = { quote: "SOL" as const, baseRaw: B(100), quoteRaw: B(1e9), baseBalance: B(100), solLamports: B(2e9), usdcBalance: B(0) };
  assert.equal(balanceError(base), null);
  assert.match(balanceError({ ...base, baseBalance: B(99) })!, /Not enough/);
  assert.match(balanceError({ ...base, solLamports: B(1e9) })!, /Not enough SOL/);
  assert.match(balanceError({ ...base, quote: "USDC", quoteRaw: B(5e6), usdcBalance: B(1e6) })!, /USDC/);
  assert.match(balanceError({ ...base, quote: "USDC", quoteRaw: B(5e6), usdcBalance: B(5e6), solLamports: B(1e6) })!, /rent/);
});

test("customizable pool PDA matches the SDK", () => {
  for (const q of [WSOL_MINT, USDC_MINT]) {
    assert.equal(deriveCustomizablePool(MINT, q), deriveCustomizablePoolAddress(new PublicKey(MINT), new PublicKey(q)).toBase58());
    assert.equal(deriveCustomizablePool(q, MINT), deriveCustomizablePool(MINT, q));
  }
});

test("links", () => {
  assert.equal(meteoraPoolUrl("P"), "https://app.meteora.ag/dammv2/P");
  assert.equal(jupiterBuyUrl("M"), "https://jup.ag/tokens/M?refId=yfgv2ibxy07v");
});

test("display price matches SDK sqrtPrice math (full range)", () => {
  const cp = new CpAmm(new Connection("http://127.0.0.1:1"));
  for (const [baseUi, baseDec, quoteUi, quoteDec] of [
    ["100000000", 6, "10", 9], // 10% of 1B for 10 SOL
    ["1000000000", 9, "0.5", 9],
    ["250000", 6, "5000", 6], // USDC
    ["1", 0, "1", 9],
  ] as const) {
    const a = parseUiAmount(baseUi, baseDec)!;
    const b = parseUiAmount(quoteUi, quoteDec)!;
    const { initSqrtPrice, liquidityDelta } = cp.preparePoolCreationParams({
      tokenAAmount: new BN(a.toString()),
      tokenBAmount: new BN(b.toString()),
      minSqrtPrice: MIN_SQRT_PRICE,
      maxSqrtPrice: MAX_SQRT_PRICE,
      collectFeeMode: CollectFeeMode.OnlyB,
    });
    assert.ok(initSqrtPrice.gt(MIN_SQRT_PRICE) && initSqrtPrice.lt(MAX_SQRT_PRICE));
    assert.ok(liquidityDelta.gtn(0));
    const sdk = Number(getPriceFromSqrtPrice(initSqrtPrice, baseDec, quoteDec).toString());
    const ours = initialPrice(a, baseDec, b, quoteDec);
    assert.ok(Math.abs(sdk - ours) / ours < 1e-6, `price ${sdk} vs ${ours}`);
  }
  assert.ok(Math.abs(impliedFdv(0.0000001, B("1000000000000000"), 6) - 100) < 1e-9);
});

test("assembleDammV2PoolTx builds a well-formed tx (offline)", async () => {
  const conn = new Connection("http://127.0.0.1:1");
  const owner = Keypair.generate().publicKey;
  const baseMint = Keypair.generate().publicKey;
  const positionNftKeypair = Keypair.generate();
  for (const [quote, lock] of [["SOL", false], ["SOL", true], ["USDC", true]] as const) {
    const r = await assembleDammV2PoolTx({
      conn,
      owner,
      baseMint,
      quote,
      baseRaw: B("100000000000000"),
      quoteRaw: quote === "SOL" ? B(1e9) : B(100e6),
      feeBps: 100,
      lockLiquidity: lock,
      baseProgram: TOKEN_PROGRAM_ID,
      quoteProgram: TOKEN_PROGRAM_ID,
      baseDecimals: 6,
      positionNftKeypair,
    });
    const tx: Transaction = r.transaction;
    assert.ok(tx.feePayer!.equals(owner));
    assert.equal(r.pool, deriveCustomizablePool(baseMint.toBase58(), QUOTES[quote].mint));
    const programs = tx.instructions.map((ix) => ix.programId.toBase58());
    assert.equal(programs[0], "ComputeBudget111111111111111111111111111111");
    const damm = tx.instructions.filter((ix) => ix.programId.toBase58() === DAMM_V2_PROGRAM_ID);
    assert.equal(damm.length, lock ? 2 : 1, "initialize (+ permanent lock)");
    // Only the owner and the position NFT mint sign.
    tx.recentBlockhash = "11111111111111111111111111111111";
    const signers = tx.compileMessage().accountKeys.slice(0, tx.compileMessage().header.numRequiredSignatures).map((k) => k.toBase58());
    assert.deepEqual(new Set(signers), new Set([owner.toBase58(), positionNftKeypair.publicKey.toBase58()]));
    tx.partialSign(positionNftKeypair);
    const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length;
    assert.ok(bytes <= 1232, `tx is ${bytes} bytes`);
    console.log(`  ${quote} lock=${lock}: ${tx.instructions.length} ixs, ${bytes} bytes`);
  }
});

test("simErrorMessage hides internals", () => {
  assert.match(simErrorMessage(["Program log: Error: insufficient funds"], {}), /Not enough/);
  assert.match(simErrorMessage(["Allocate: account Address { .. } already in use"], {}), /already exists/);
  assert.doesNotMatch(simErrorMessage(["weird rpc stuff https://x"], {}), /https/);
});

test("mainnet simulation (POOL_SIM=1)", { skip: process.env.POOL_SIM !== "1" }, async () => {
  const conn = new Connection(process.env.SIM_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
  const owner = new PublicKey(process.env.SIM_OWNER || OWNER);
  const baseMint = new PublicKey(process.env.SIM_MINT || MINT);
  for (const lock of [false, true]) {
    const r = await buildDammV2PoolTx({
      conn,
      owner,
      baseMint,
      quote: "SOL",
      baseRaw: B(process.env.SIM_BASE_RAW || "1000000000"),
      quoteRaw: B(10_000_000), // 0.01 SOL
      feeBps: 100,
      lockLiquidity: lock,
    });
    const vtx = new VersionedTransaction(r.transaction.compileMessage());
    const sim = await conn.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true });
    if (sim.value.err) console.log(sim.value.logs);
    assert.equal(sim.value.err, null);
    assert.ok(sim.value.logs?.some((l) => l.includes(DAMM_V2_PROGRAM_ID)));
    console.log(
      `  lock=${lock} pool=${r.pool} price=${r.price} rent+fees=${r.estimatedRentLamports / 1e9} SOL CU=${sim.value.unitsConsumed} bytes=${r.transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).length}`,
    );
  }
});
