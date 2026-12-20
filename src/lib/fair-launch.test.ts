/**
 * Offline unit tests for Solana v1 (SIMD-0385) transaction builder and Fair
 * launch instruction/transaction layout.
 *
 * Run via: npm run test:fair
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fairPoolTradable, fairTradeLink } from "./fair-trade-link";
import { Keypair, PublicKey, SystemProgram, ComputeBudgetProgram } from "@solana/web3.js";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { createNoopSigner, publicKey, signerIdentity } from "@metaplex-foundation/umi";
import { mplTokenMetadata } from "@metaplex-foundation/mpl-token-metadata";
import { genesis, getSetLaunchPoolBucketV2BehaviorsInstructionDataSerializer } from "@metaplex-foundation/genesis";
import {
  buildFairLaunchTransactions,
  FAIR_POOL_PCT,
  FAIR_LP_PCT,
  FAIR_CREATOR_PCT,
  FAIR_TOTAL_SUPPLY_RAW,
  FAIR_POOL_ALLOCATION_RAW,
  FAIR_LP_ALLOCATION_RAW,
  FAIR_CREATOR_ALLOCATION_RAW,
  FAIR_SOL_TO_LP_BPS,
  isFairAllocationGraduatable,
  FAIR_PROGRAM_ID,
  FAIR_V1_SETUP_CONFIG,
  FAIR_V1_CLAIM_CONFIG,
} from "@/lib/fair-launch";
import {
  buildV1Transaction,
  parseV1Transaction,
  verifyV1TransactionSignatures,
  SOLANA_V1_VERSION_BYTE,
  SOLANA_V1_MAX_TX_BYTES,
  SOLANA_V1_MAX_ACCOUNTS,
  SOLANA_V1_MAX_INSTRUCTIONS,
  V1_CONFIG_MASK,
  COMPUTE_BUDGET_PROGRAM_ID,
} from "@/lib/solana-v1-tx";

const DUMMY_BLOCKHASH = "11111111111111111111111111111111";

describe("solana-v1-tx (SIMD-0385)", () => {
  it("encodes 0x81 header, TransactionConfigMask, deduplicated/ordered accounts, and verifiable Ed25519 signatures", () => {
    const payer = Keypair.generate();
    const extraWritableSigner = Keypair.generate();
    const readonlySigner = Keypair.generate();
    const writableAccount = Keypair.generate().publicKey;
    const readonlyAccount = Keypair.generate().publicKey;
    const customProgram = Keypair.generate().publicKey;

    const built = buildV1Transaction({
      feePayer: payer.publicKey,
      recentBlockhash: DUMMY_BLOCKHASH,
      instructions: [
        {
          programId: customProgram,
          keys: [
            // Intentionally unordered & duplicated to verify dedup + privilege merge + 4-group sort
            { pubkey: readonlyAccount, isSigner: false, isWritable: false },
            { pubkey: writableAccount, isSigner: false, isWritable: true },
            { pubkey: readonlySigner.publicKey, isSigner: true, isWritable: false },
            { pubkey: extraWritableSigner.publicKey, isSigner: true, isWritable: false },
            { pubkey: extraWritableSigner.publicKey, isSigner: false, isWritable: true },
            { pubkey: payer.publicKey, isSigner: false, isWritable: false },
            { pubkey: writableAccount, isSigner: false, isWritable: false },
          ],
          data: new Uint8Array([1, 2, 3, 4]),
        },
        SystemProgram.transfer({
          fromPubkey: payer.publicKey,
          toPubkey: writableAccount,
          lamports: 1_000,
        }),
      ],
      config: {
        priorityFeeLamports: BigInt(123_456),
        computeUnitLimit: 350_000,
        loadedAccountsDataSizeLimit: 2 * 1024 * 1024,
        heapSize: 64 * 1024,
      },
      signers: [payer, extraWritableSigner, readonlySigner],
    });

    assert.equal(built.raw[0], SOLANA_V1_VERSION_BYTE, "starts with 0x81 version byte");
    assert.equal(
      built.configMask,
      V1_CONFIG_MASK.PRIORITY_FEE |
        V1_CONFIG_MASK.COMPUTE_UNIT_LIMIT |
        V1_CONFIG_MASK.LOADED_ACCOUNTS_DATA_SIZE_LIMIT |
        V1_CONFIG_MASK.HEAP_SIZE,
    );

    // Strict account deduplication
    assert.equal(new Set(built.accountKeys).size, built.accountKeys.length, "no duplicate addresses");

    // Proper 4-group SIMD-0385 ordering
    assert.equal(built.accountKeys[0], payer.publicKey.toBase58(), "fee payer at index 0");
    assert.equal(built.accountKeys[1], extraWritableSigner.publicKey.toBase58(), "merged writable signer");
    assert.equal(built.accountKeys[2], readonlySigner.publicKey.toBase58(), "readonly signer");
    assert.equal(built.numRequiredSignatures, 3);
    assert.equal(built.numReadonlySignedAccounts, 1);
    assert.equal(built.accountKeys[3], writableAccount.toBase58(), "writable non-signer");

    // Parse round-trip
    const parsed = parseV1Transaction(built.raw);
    assert.equal(parsed.versionByte, 0x81);
    assert.equal(parsed.recentBlockhash, DUMMY_BLOCKHASH);
    assert.equal(parsed.config.priorityFeeLamports, BigInt(123_456));
    assert.equal(parsed.config.computeUnitLimit, 350_000);
    assert.equal(parsed.config.loadedAccountsDataSizeLimit, 2 * 1024 * 1024);
    assert.equal(parsed.config.heapSize, 64 * 1024);
    assert.equal(parsed.instructions.length, 2);
    assert.deepEqual(Array.from(parsed.instructions[0].data), [1, 2, 3, 4]);
    assert.equal(parsed.signatures.length, 3);

    // Cryptographic Ed25519 signature verification over exact messageBytes
    assert.equal(verifyV1TransactionSignatures(built.raw), true);

    // Tampering with a single message byte invalidates signature verification
    const tampered = new Uint8Array(built.raw);
    tampered[5] ^= 0xff;
    assert.equal(verifyV1TransactionSignatures(tampered), false);
  });

  it("rejects ComputeBudgetProgram instructions in v1 transactions", () => {
    const payer = Keypair.generate();
    assert.throws(
      () =>
        buildV1Transaction({
          feePayer: payer.publicKey,
          recentBlockhash: DUMMY_BLOCKHASH,
          instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 })],
          config: { computeUnitLimit: 100_000, loadedAccountsDataSizeLimit: 64 * 1024 },
          signers: [payer],
        }),
      /ComputeBudgetProgram/,
    );
  });

  it("enforces max 64 accounts, max 64 instructions, and max 4096 bytes", () => {
    const payer = Keypair.generate();
    const prog = Keypair.generate().publicKey;

    // > 64 accounts
    const manyKeys = Array.from({ length: 65 }, () => ({
      pubkey: Keypair.generate().publicKey,
      isSigner: false,
      isWritable: false,
    }));
    assert.throws(
      () =>
        buildV1Transaction({
          feePayer: payer.publicKey,
          recentBlockhash: DUMMY_BLOCKHASH,
          instructions: [{ programId: prog, keys: manyKeys, data: new Uint8Array() }],
          config: { computeUnitLimit: 100_000, loadedAccountsDataSizeLimit: 64 * 1024 },
          signers: [payer],
        }),
      /max 64/,
    );

    // > 64 instructions
    const manyIxs = Array.from({ length: 65 }, () => ({
      programId: prog,
      keys: [],
      data: new Uint8Array([0]),
    }));
    assert.throws(
      () =>
        buildV1Transaction({
          feePayer: payer.publicKey,
          recentBlockhash: DUMMY_BLOCKHASH,
          instructions: manyIxs,
          config: { computeUnitLimit: 100_000, loadedAccountsDataSizeLimit: 64 * 1024 },
          signers: [payer],
        }),
      /max 64/,
    );

    // > 4096 bytes
    assert.throws(
      () =>
        buildV1Transaction({
          feePayer: payer.publicKey,
          recentBlockhash: DUMMY_BLOCKHASH,
          instructions: [{ programId: prog, keys: [], data: new Uint8Array(4050) }],
          config: { computeUnitLimit: 100_000, loadedAccountsDataSizeLimit: 64 * 1024 },
          signers: [payer],
        }),
      /max 4096/,
    );
  });
});

function makeTestUmi(payer: Keypair) {
  const umi = createUmi("https://api.mainnet-beta.solana.com")
    .use(mplTokenMetadata())
    .use(genesis());
  umi.use(signerIdentity(createNoopSigner(publicKey(payer.publicKey.toBase58()))));
  return umi;
}

async function buildFairV1Suite(opts: { minDepositSol?: number | null; maxDepositSol?: number | null }) {
  const payer = Keypair.generate();
  const creator = Keypair.generate();
  const umi = makeTestUmi(payer);

  const built = await buildFairLaunchTransactions(umi, {
    name: "Fair V1 Test",
    symbol: "FAIRV1",
    uri: "https://sol.new/api/metadata/test.json",
    creatorWallet: creator.publicKey.toBase58(),
    feeRecipient: payer.publicKey.toBase58(),
    minDepositSol: opts.minDepositSol ?? null,
    maxDepositSol: opts.maxDepositSol ?? null,
    startTimeSecs: 1_800_000_000,
  });

  const setupTx = built.buildSetupV1Tx({
    feePayer: payer.publicKey.toBase58(),
    recentBlockhash: DUMMY_BLOCKHASH,
    signers: [payer],
  });

  const claimTx = built.buildClaimCreatorV1Tx({
    feePayer: payer.publicKey.toBase58(),
    recentBlockhash: DUMMY_BLOCKHASH,
    signers: [payer],
  });

  return { built, setupTx, claimTx, payer };
}

for (const [label, opts] of [
  ["default (no limits)", {}],
  ["with min/max limits", { minDepositSol: 0.05, maxDepositSol: 10 }],
] as const) {
  describe(`Fair launch v1 transaction — ${label}`, () => {
    it("packs all setup + finalizeV2 instructions into 1 atomic v1 tx with valid signatures and no ComputeBudget ixs", async () => {
      const { built, setupTx, claimTx } = await buildFairV1Suite(opts);

      // No ComputeBudget instructions anywhere
      for (const ix of [...built.setupInstructions, ...built.claimCreatorInstructions]) {
        assert.notEqual(
          typeof ix.programId === "string" ? ix.programId : ix.programId.toBase58(),
          COMPUTE_BUDGET_PROGRAM_ID,
          "must not emit ComputeBudget instructions in v1",
        );
      }

      // Setup tx invariants
      assert.equal(setupTx.raw[0], SOLANA_V1_VERSION_BYTE);
      assert.ok(setupTx.raw.length <= SOLANA_V1_MAX_TX_BYTES, `setupTx is ${setupTx.raw.length} B`);
      assert.ok(setupTx.accountKeys.length <= SOLANA_V1_MAX_ACCOUNTS, `setupTx has ${setupTx.accountKeys.length} accounts`);
      assert.ok(setupTx.numInstructions <= SOLANA_V1_MAX_INSTRUCTIONS);
      assert.equal(setupTx.numRequiredSignatures, 2, "signed by fee payer + baseMint");
      assert.equal(verifyV1TransactionSignatures(setupTx.raw), true, "setupTx Ed25519 signatures valid");

      const parsedSetup = parseV1Transaction(setupTx.raw);
      assert.equal(parsedSetup.config.priorityFeeLamports, FAIR_V1_SETUP_CONFIG.priorityFeeLamports);
      assert.equal(parsedSetup.config.computeUnitLimit, FAIR_V1_SETUP_CONFIG.computeUnitLimit);
      assert.equal(
        parsedSetup.config.loadedAccountsDataSizeLimit,
        FAIR_V1_SETUP_CONFIG.loadedAccountsDataSizeLimit,
      );

      // Creator claim v1 tx invariants
      assert.equal(claimTx.raw[0], SOLANA_V1_VERSION_BYTE);
      assert.ok(claimTx.raw.length <= SOLANA_V1_MAX_TX_BYTES, `claimTx is ${claimTx.raw.length} B`);
      assert.equal(claimTx.numRequiredSignatures, 1, "signed by fee payer");
      assert.equal(verifyV1TransactionSignatures(claimTx.raw), true, "claimTx Ed25519 signature valid");

      const parsedClaim = parseV1Transaction(claimTx.raw);
      assert.equal(parsedClaim.config.computeUnitLimit, FAIR_V1_CLAIM_CONFIG.computeUnitLimit);

      console.log(
        `  ${label}: setup=${setupTx.raw.length}B (${setupTx.accountKeys.length} accts, ${setupTx.numInstructions} ixs), claim=${claimTx.raw.length}B`,
      );
    });

    it("passes all 4 bucket PDAs as read-only remaining accounts to finalizeV2", async () => {
      const { built } = await buildFairV1Suite(opts);
      const finalizeIx = built.setupInstructions[built.setupInstructions.length - 1];
      assert.equal(finalizeIx.programId, FAIR_PROGRAM_ID);

      // finalizeV2 has 3 fixed accounts (genesisAccount, baseMint, authority) + 4 bucket PDAs
      assert.equal(finalizeIx.keys.length, 7);
      const remaining = finalizeIx.keys.slice(3);
      const remainingPks = remaining.map((k) =>
        typeof k.pubkey === "string" ? k.pubkey : (k.pubkey as PublicKey).toBase58(),
      );
      assert.deepEqual(remainingPks, [
        built.unlockedFeeBucket,
        built.meteoraLpBucket,
        built.launchPoolBucket,
        built.unlockedCreatorBucket,
      ]);
      for (const k of remaining) {
        assert.equal(k.isSigner, false);
        assert.equal(k.isWritable, false);
      }
    });

    it("sets 95/5 quote split targeting Meteora LP UnlockedBucketV2 (no SendStartPrice)", async () => {
      const { built } = await buildFairV1Suite(opts);
      // setLaunchPoolBucketV2Behaviors is immediately before finalizeV2
      const behaviorsIx = built.setupInstructions[built.setupInstructions.length - 2];
      assert.equal(behaviorsIx.programId, FAIR_PROGRAM_ID);

      const [decoded] = getSetLaunchPoolBucketV2BehaviorsInstructionDataSerializer().deserialize(
        behaviorsIx.data,
      );
      const behaviors = decoded.endBehaviors as Array<{
        __kind: string;
        destinationBucket?: { toString(): string };
        percentageBps?: number;
      }>;

      const toMeteora = behaviors.filter((b) => b.destinationBucket?.toString() === built.meteoraLpBucket);
      assert.equal(
        toMeteora.filter((b) => b.__kind === "SendQuoteTokenPercentage").length,
        1,
        "exactly one SendQuoteTokenPercentage to Meteora LP bucket",
      );
      assert.equal(
        behaviors.filter((b) => b.__kind === "SendStartPrice").length,
        0,
        "no SendStartPrice for UnlockedBucketV2 Meteora LP",
      );
      assert.equal(built.raydiumBucket, null, "new Fair launches do not create a Raydium bucket");
      const totalBps = behaviors
        .filter((b) => b.__kind === "SendQuoteTokenPercentage")
        .reduce((s, b) => s + (b.percentageBps ?? 0), 0);
      assert.equal(totalBps, 10_000, "quote percentages add up to 100%");
    });
  });
}

// ─── USDC quote currency ────────────────────────────────────────────────────
import {
  parseFairQuote,
  fairQuoteInfoForMint,
  quoteAmountToRaw,
  USDC_MINT_MAINNET,
  USDC_MINT_DEVNET,
  WSOL_MINT_ADDRESS,
} from "@/lib/fair-launch";
import { buildFairDepositTx, buildFairWithdrawTx, buildFairClaimTx } from "@/lib/fair-pool-user-tx";
import { findAssociatedTokenPda } from "@metaplex-foundation/mpl-toolbox";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

function ataOf(umi: ReturnType<typeof makeTestUmi>, mint: string, owner: string) {
  const [ata] = findAssociatedTokenPda(umi, { mint: publicKey(mint), owner: publicKey(owner) });
  return ata.toString();
}

describe("Fair quote currency helpers", () => {
  it("resolves SOL / USDC symbols and mints per network", () => {
    assert.equal(parseFairQuote(undefined)!.mint, WSOL_MINT_ADDRESS);
    assert.equal(parseFairQuote("SOL")!.decimals, 9);
    const m = parseFairQuote("USDC", "mainnet")!;
    assert.deepEqual([m.symbol, m.mint, m.decimals, m.isSol], ["USDC", USDC_MINT_MAINNET, 6, false]);
    assert.equal(parseFairQuote("usdc", "devnet")!.mint, USDC_MINT_DEVNET);
    assert.equal(parseFairQuote(USDC_MINT_MAINNET)!.symbol, "USDC");
    assert.equal(parseFairQuote("BONK"), null);
    assert.equal(fairQuoteInfoForMint(USDC_MINT_DEVNET).symbol, "USDC");
    assert.equal(fairQuoteInfoForMint(WSOL_MINT_ADDRESS).symbol, "SOL");
  });

  it("scales UI amounts exactly by quote decimals", () => {
    assert.equal(quoteAmountToRaw("25", 6), BigInt(25_000_000));
    assert.equal(quoteAmountToRaw("0.1", 6), BigInt(100_000));
    assert.equal(quoteAmountToRaw("1.000001", 6), BigInt(1_000_001));
    assert.equal(quoteAmountToRaw("0.1", 9), BigInt(100_000_000));
    assert.equal(quoteAmountToRaw("0.0000001", 6), null, "more than 6 dp rejected for USDC");
    assert.equal(quoteAmountToRaw("0", 6), null);
    assert.equal(quoteAmountToRaw("abc", 6), null);
  });
});

describe("Fair launch v1 transaction — USDC quote", () => {
  it("passes the USDC mint to every Genesis instruction that takes a quote mint", async () => {
    const payer = Keypair.generate();
    const creator = Keypair.generate();
    const umi = makeTestUmi(payer);
    const built = await buildFairLaunchTransactions(umi, {
      name: "USDC Fair",
      symbol: "USDCF",
      uri: "https://sol.new/api/metadata/test.json",
      creatorWallet: creator.publicKey.toBase58(),
      feeRecipient: payer.publicKey.toBase58(),
      quoteMint: "USDC",
      network: "mainnet",
      minDepositSol: 5,
      maxDepositSol: 1000,
      startTimeSecs: 1_800_000_000,
    });
    assert.equal(built.quoteMint, USDC_MINT_MAINNET);
    assert.equal(built.quoteSymbol, "USDC");
    assert.equal(built.quoteDecimals, 6);

    const keysOf = (ix: { keys: Array<{ pubkey: unknown }> }) =>
      ix.keys.map((k) => (typeof k.pubkey === "string" ? k.pubkey : (k.pubkey as PublicKey).toBase58()));
    const all = built.setupInstructions.flatMap(keysOf);
    assert.ok(all.includes(USDC_MINT_MAINNET), "USDC mint present");
    assert.ok(!all.includes(WSOL_MINT_ADDRESS), "no WSOL mint anywhere in a USDC launch");

    // Every bucket's quote ATA must be derived from the USDC mint.
    const feeQuoteAta = ataOf(umi, USDC_MINT_MAINNET, built.unlockedFeeBucket);
    const creatorQuoteAta = ataOf(umi, USDC_MINT_MAINNET, built.unlockedCreatorBucket);
    const poolQuoteAta = ataOf(umi, USDC_MINT_MAINNET, built.launchPoolBucket);
    for (const ata of [feeQuoteAta, creatorQuoteAta, poolQuoteAta]) assert.ok(all.includes(ata), `quote ATA ${ata}`);

    // Min/max extensions use 6-decimal USDC units (5 USDC = 5_000_000, 1000 USDC = 1_000_000_000).
    const data = built.setupInstructions.map((ix) => Buffer.from(ix.data).toString("hex")).join("|");
    const le = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b.toString("hex"); };
    assert.ok(data.includes(le(BigInt(5_000_000))), "min deposit 5 USDC scaled by 1e6");
    assert.ok(data.includes(le(BigInt(1_000_000_000))), "max deposit 1000 USDC scaled by 1e6");

    // Creator claim tx also carries the USDC mint.
    assert.ok(built.claimCreatorInstructions.flatMap(keysOf).includes(USDC_MINT_MAINNET));

    const setupTx = built.buildSetupV1Tx({
      feePayer: payer.publicKey.toBase58(),
      recentBlockhash: DUMMY_BLOCKHASH,
      signers: [payer],
    });
    assert.equal(setupTx.raw[0], SOLANA_V1_VERSION_BYTE);
    assert.ok(setupTx.raw.length <= SOLANA_V1_MAX_TX_BYTES);
    assert.equal(verifyV1TransactionSignatures(setupTx.raw), true);
  });

  it("keeps SOL launches on WSOL by default", async () => {
    const { built } = await buildFairV1Suite({});
    const all = built.setupInstructions.flatMap((ix) =>
      ix.keys.map((k) => (typeof k.pubkey === "string" ? k.pubkey : (k.pubkey as PublicKey).toBase58())),
    );
    assert.equal(built.quoteSymbol, "SOL");
    assert.ok(all.includes(WSOL_MINT_ADDRESS));
    assert.ok(!all.includes(USDC_MINT_MAINNET));
  });
});

describe("Fair pool user transactions — USDC quote", () => {
  const genesisAccount = Keypair.generate().publicKey.toBase58();
  const bucket = Keypair.generate().publicKey.toBase58();
  const baseMint = Keypair.generate().publicKey.toBase58();

  function summarize(builder: { getInstructions(): Array<{ programId: unknown; data: Uint8Array; keys: Array<{ pubkey: unknown }> }> }) {
    return builder.getInstructions().map((ix) => ({
      program: String(ix.programId),
      data: Array.from(ix.data),
      keys: ix.keys.map((k) => String(k.pubkey)),
    }));
  }

  it("USDC deposit: no SOL transfer, no syncNative, no closeAccount; deposits 6-decimal amount from USDC ATA", () => {
    const user = Keypair.generate();
    const umi = makeTestUmi(user);
    const amount = quoteAmountToRaw("12.5", 6)!;
    const ixs = summarize(
      buildFairDepositTx(umi, { genesisAccount, bucket, baseMint, quoteMint: USDC_MINT_MAINNET, amountLamports: amount }),
    );
    assert.ok(!ixs.some((ix) => ix.program === SYSTEM_PROGRAM), "no native SOL transfer");
    const tokenIxs = ixs.filter((ix) => ix.program === TOKEN_PROGRAM);
    assert.ok(!tokenIxs.some((ix) => ix.data[0] === 17), "no SyncNative");
    assert.ok(!tokenIxs.some((ix) => ix.data[0] === 9), "no CloseAccount");
    const deposit = ixs.find((ix) => ix.program === FAIR_PROGRAM_ID)!;
    assert.ok(deposit, "depositLaunchPoolV2 present");
    assert.ok(deposit.keys.includes(USDC_MINT_MAINNET), "quoteMint = USDC");
    assert.ok(!deposit.keys.includes(WSOL_MINT_ADDRESS), "quoteMint is not WSOL");
    assert.ok(deposit.keys.includes(ataOf(umi, USDC_MINT_MAINNET, user.publicKey.toBase58())), "depositor USDC ATA");
    const amt = Buffer.from(deposit.data.slice(-8));
    assert.equal(amt.readBigUInt64LE(), BigInt(12_500_000));
  });

  it("USDC withdraw: never closes the user's USDC ATA", () => {
    const user = Keypair.generate();
    const umi = makeTestUmi(user);
    const ixs = summarize(
      buildFairWithdrawTx(umi, {
        genesisAccount,
        bucket,
        baseMint,
        quoteMint: USDC_MINT_MAINNET,
        amountLamports: BigInt(3_000_000),
      }),
    );
    assert.ok(!ixs.some((ix) => ix.program === TOKEN_PROGRAM && ix.data[0] === 9), "no CloseAccount");
    const w = ixs.find((ix) => ix.program === FAIR_PROGRAM_ID)!;
    assert.ok(w.keys.includes(USDC_MINT_MAINNET));
  });

  it("USDC claim passes USDC quote mint", () => {
    const umi = makeTestUmi(Keypair.generate());
    const ixs = summarize(buildFairClaimTx(umi, { genesisAccount, bucket, baseMint, quoteMint: USDC_MINT_MAINNET }));
    assert.ok(ixs[0].keys.includes(USDC_MINT_MAINNET));
  });

  it("SOL deposit keeps wrap -> deposit -> close WSOL ATA", () => {
    const umi = makeTestUmi(Keypair.generate());
    for (const quoteMint of [undefined, WSOL_MINT_ADDRESS]) {
      const ixs = summarize(
        buildFairDepositTx(umi, { genesisAccount, bucket, baseMint, quoteMint, amountLamports: BigInt(100_000_000) }),
      );
      assert.ok(ixs.some((ix) => ix.program === SYSTEM_PROGRAM), "SOL transfer to wrap");
      const tokenIxs = ixs.filter((ix) => ix.program === TOKEN_PROGRAM);
      assert.ok(tokenIxs.some((ix) => ix.data[0] === 17), "SyncNative");
      assert.ok(tokenIxs.some((ix) => ix.data[0] === 9), "CloseAccount unwrap");
    }
  });
});

import {
  fairBuyerClaimEligibility,
  fairCreatorClaimEligibility,
  fairWithdrawEligibility,
} from "@/lib/fair-claim-eligibility";

describe("fair claim eligibility", () => {
  const base = {
    loading: false,
    walletConnected: true,
    phase: "claiming",
    claimStartTs: 1000,
    claimEndTs: 2000,
    quoteTokenDepositTotal: "20000000",
    depositCount: 1,
    userDepositRaw: "20000000",
    userClaimed: false,
    nowSecs: 1500,
  };

  it("buyer: eligible depositor during claim window", () => {
    assert.deepEqual(fairBuyerClaimEligibility(base), { eligible: true, reason: null });
  });
  it("buyer: not connected", () => {
    assert.equal(fairBuyerClaimEligibility({ ...base, walletConnected: false }).eligible, false);
  });
  it("buyer: loading never enables", () => {
    assert.equal(fairBuyerClaimEligibility({ ...base, loading: true }).eligible, false);
  });
  it("buyer: no deposit", () => {
    for (const d of [null, undefined, "0"]) {
      assert.deepEqual(fairBuyerClaimEligibility({ ...base, userDepositRaw: d }), {
        eligible: false,
        reason: "You didn't deposit in this launch.",
      });
    }
  });
  it("buyer: already claimed", () => {
    assert.equal(fairBuyerClaimEligibility({ ...base, userClaimed: true }).reason, "Already claimed.");
  });
  it("buyer: pool with no deposits", () => {
    assert.equal(
      fairBuyerClaimEligibility({ ...base, quoteTokenDepositTotal: "0", userDepositRaw: null }).reason,
      "No deposits were made in this launch.",
    );
  });
  it("buyer: window not open / ended / wrong phase", () => {
    assert.equal(fairBuyerClaimEligibility({ ...base, phase: "transitioning" }).reason, "Claim window hasn't opened yet.");
    assert.equal(fairBuyerClaimEligibility({ ...base, nowSecs: 999 }).reason, "Claim window hasn't opened yet.");
    assert.equal(fairBuyerClaimEligibility({ ...base, nowSecs: 2000 }).reason, "Claim window ended.");
    assert.equal(fairBuyerClaimEligibility({ ...base, phase: "ended" }).reason, "Claim window ended.");
    assert.equal(fairBuyerClaimEligibility({ ...base, phase: "unknown" }).eligible, false);
  });

  const cbase = {
    loading: false,
    wallet: "CREATOR",
    creatorRecipient: "CREATOR",
    creatorBucket: "BUCKET",
    creatorTokenAllocation: "10000000000000000",
    creatorClaimed: false,
    creatorClaimStartTs: 100,
    creatorClaimEndTs: 5000,
    nowSecs: 1500,
  };
  it("creator: eligible", () => {
    assert.equal(fairCreatorClaimEligibility(cbase).eligible, true);
  });
  it("creator: non-creator / claimed / expired / loading", () => {
    assert.equal(fairCreatorClaimEligibility({ ...cbase, wallet: "OTHER" }).eligible, false);
    assert.equal(fairCreatorClaimEligibility({ ...cbase, creatorClaimed: true }).reason, "Creator allocation already claimed.");
    assert.equal(fairCreatorClaimEligibility({ ...cbase, nowSecs: 5000 }).reason, "Creator claim window ended.");
    assert.equal(fairCreatorClaimEligibility({ ...cbase, nowSecs: 50 }).reason, "Creator claim hasn't opened yet.");
    assert.equal(fairCreatorClaimEligibility({ ...cbase, loading: true }).eligible, false);
    assert.equal(fairCreatorClaimEligibility({ ...cbase, wallet: null }).eligible, false);
  });

  it("withdraw: needs active deposit in deposit window", () => {
    const w = { loading: false, walletConnected: true, phase: "depositing", userDepositRaw: "5" };
    assert.equal(fairWithdrawEligibility(w).eligible, true);
    assert.equal(fairWithdrawEligibility({ ...w, userDepositRaw: "0" }).eligible, false);
    assert.equal(fairWithdrawEligibility({ ...w, userDepositRaw: null }).eligible, false);
    assert.equal(fairWithdrawEligibility({ ...w, phase: "claiming" }).eligible, false);
    assert.equal(fairWithdrawEligibility({ ...w, loading: true }).eligible, false);
  });
});

import {
  estimateFairClaimCost,
  estimateFairSettlementCost,
  formatSolCost,
} from "@/lib/fair-action-costs";
import { FAIR_CLAIM_WINDOW_SECS } from "@/lib/fair-launch";

describe("fair action costs + claim window", () => {
  it("claim cost: tx fee only when ATA exists, + ATA rent otherwise/unknown", () => {
    assert.equal(estimateFairClaimCost(true).lamports, 5_000);
    assert.equal(estimateFairClaimCost(false).lamports, 759_475);
    assert.equal(estimateFairClaimCost(null).lamports, 759_475);
  });
  it("settlement trigger cost is the base tx fee", () => {
    assert.equal(estimateFairSettlementCost().lamports, 5_000);
    assert.equal(formatSolCost(0.000005), "0.000005 SOL");
  });
  it("new Fair launches use a 7-day claim window", () => {
    assert.equal(FAIR_CLAIM_WINDOW_SECS, 7 * 86_400);
  });
});

describe("fair trade links", () => {
  it("points mainnet pools at the Jupiter swap pair for the pool's quote currency", () => {
    assert.equal(
      fairTradeLink({ mint: "MINT", quoteSymbol: "SOL", network: "mainnet" }).href,
      "https://jup.ag/swap/SOL-MINT?refId=yfgv2ibxy07v",
    );
    const u = fairTradeLink({ mint: "MINT", quoteSymbol: "USDC", network: "mainnet" });
    assert.equal(u.href, "https://jup.ag/swap/USDC-MINT?refId=yfgv2ibxy07v");
    assert.equal(u.label, "Trade on Jupiter");
  });
  it("defaults unknown quote to SOL", () => {
    assert.equal(fairTradeLink({ mint: "MINT" }).href, "https://jup.ag/swap/SOL-MINT?refId=yfgv2ibxy07v");
  });
  it("uses Raydium devnet swap for devnet pools", () => {
    assert.equal(
      fairTradeLink({ mint: "MINT", quoteSymbol: "SOL", network: "devnet" }).href,
      "https://raydium.io/swap/?inputMint=sol&outputMint=MINT&cluster=devnet",
    );
    assert.equal(
      fairTradeLink({ mint: "MINT", quoteSymbol: "USDC", network: "devnet" }).href,
      "https://raydium.io/swap/?inputMint=4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU&outputMint=MINT&cluster=devnet",
    );
  });
  it("treats a pool as tradable only once Raydium graduation is recorded", () => {
    assert.equal(fairPoolTradable({ raydiumGraduated: true, phase: "claiming" }), true);
    assert.equal(fairPoolTradable({ raydiumGraduated: false, phase: "claiming" }), false);
    assert.equal(fairPoolTradable({ phase: "ended" }), false);
  });
});

import {
  parseFairDepositWindow,
  parseFairClaimWindow,
  formatClaimWindowLabel,
} from "@/lib/fair-launch";
import {
  fairClearingPrice,
  formatPriceHuman,
  formatPriceExact,
  quoteToUsd,
  formatUsdPrice,
} from "@/lib/fair-price";

describe("fair deposit window bounds (10–69 min)", () => {
  it("accepts 10..69 minutes", () => {
    for (let m = 10; m <= 69; m++) {
      assert.deepEqual(parseFairDepositWindow({ depositWindowMins: m }), { ok: true, secs: m * 60 });
      assert.deepEqual(parseFairDepositWindow({ depositWindowSecs: m * 60 }), { ok: true, secs: m * 60 });
    }
  });
  it("rejects 9 min and 70 min", () => {
    assert.equal(parseFairDepositWindow({ depositWindowMins: 9 }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowMins: 70 }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowSecs: 540 }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowSecs: 4200 }).ok, false);
  });
  it("rejects fractional, non-numeric, negative and mismatched values", () => {
    assert.equal(parseFairDepositWindow({ depositWindowMins: 10.5 }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowMins: "abc" }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowMins: -30 }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowMins: true }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowSecs: 630 }).ok, false);
    assert.equal(parseFairDepositWindow({ depositWindowMins: 30, depositWindowSecs: 1801 }).ok, false);
  });
  it("defaults to 69 minutes when omitted", () => {
    assert.deepEqual(parseFairDepositWindow({}), { ok: true, secs: 4140 });
  });
});

describe("fair claim window bounds (1h–7d)", () => {
  it("accepts 1 hour .. 7 days", () => {
    for (const secs of [3600, 3601, 6 * 3600, 86_400, 3 * 86_400, 604_800]) {
      assert.deepEqual(parseFairClaimWindow({ claimWindowSecs: secs }), { ok: true, secs });
    }
    assert.deepEqual(parseFairClaimWindow({ claimWindowHours: 1 }), { ok: true, secs: 3600 });
    assert.deepEqual(parseFairClaimWindow({ claimWindowHours: 168 }), { ok: true, secs: 604_800 });
  });
  it("rejects < 1 hour and > 7 days", () => {
    assert.equal(parseFairClaimWindow({ claimWindowSecs: 3599 }).ok, false);
    assert.equal(parseFairClaimWindow({ claimWindowSecs: 60 }).ok, false);
    assert.equal(parseFairClaimWindow({ claimWindowSecs: 604_801 }).ok, false);
    assert.equal(parseFairClaimWindow({ claimWindowHours: 0.5 }).ok, false);
    assert.equal(parseFairClaimWindow({ claimWindowHours: 169 }).ok, false);
    assert.equal(parseFairClaimWindow({ claimWindowSecs: "nope" }).ok, false);
  });
  it("defaults to 7 days and labels windows", () => {
    assert.deepEqual(parseFairClaimWindow({}), { ok: true, secs: 604_800 });
    assert.equal(formatClaimWindowLabel(3600), "1 hour");
    assert.equal(formatClaimWindowLabel(12 * 3600), "12 hours");
    assert.equal(formatClaimWindowLabel(3 * 86_400), "3 days");
    assert.equal(formatClaimWindowLabel(7 * 86_400), "7 days");
  });
});

describe("fair launch builder honours chosen windows", () => {
  const base = {
    name: "Fair Window",
    symbol: "FAIRW",
    uri: "https://sol.new/api/metadata/test.json",
    startTimeSecs: 1_800_000_000,
  };
  it("uses deposit + claim windows and keeps the v1 setup tx", async () => {
    const payer = Keypair.generate();
    const creator = Keypair.generate();
    const umi = makeTestUmi(payer);
    const built = await buildFairLaunchTransactions(umi, {
      ...base,
      creatorWallet: creator.publicKey.toBase58(),
      depositWindowSecs: 10 * 60,
      claimWindowSecs: 3600,
    });
    assert.equal(built.depositEndTs - built.depositStartTs, 600);
    assert.equal(built.claimStartTs, built.depositEndTs + 60);
    assert.equal(built.claimEndTs - built.claimStartTs, 3600);
    const tx = built.buildSetupV1Tx({
      feePayer: payer.publicKey.toBase58(),
      recentBlockhash: DUMMY_BLOCKHASH,
      signers: [payer],
    });
    assert.equal(tx.messageBytes[0], 0x81);
    assert.ok(tx.raw.length <= 4096);
  });
  it("defaults to 69 min deposit / 7 day claim", async () => {
    const payer = Keypair.generate();
    const creator = Keypair.generate();
    const built = await buildFairLaunchTransactions(makeTestUmi(payer), {
      ...base,
      creatorWallet: creator.publicKey.toBase58(),
    });
    assert.equal(built.depositEndTs - built.depositStartTs, 4140);
    assert.equal(built.claimEndTs - built.claimStartTs, 7 * 86_400);
  });
  it("builder refuses out-of-range windows", async () => {
    const payer = Keypair.generate();
    const creator = Keypair.generate();
    const umi = makeTestUmi(payer);
    await assert.rejects(
      buildFairLaunchTransactions(umi, { ...base, creatorWallet: creator.publicKey.toBase58(), depositWindowSecs: 540 }),
      /10 and 69/,
    );
    await assert.rejects(
      buildFairLaunchTransactions(umi, { ...base, creatorWallet: creator.publicKey.toBase58(), claimWindowSecs: 604_801 }),
      /1 hour and 7 days/,
    );
  });
});

describe("fair clearing price math + formatting", () => {
  const POOL_840M = "840000000000000000";
  const SUPPLY_1B = "1000000000000000000";
  it("1 USDC / 840M pool tokens keeps all significant digits", () => {
    const c = fairClearingPrice({ raisedRaw: "1000000", poolAllocationRaw: POOL_840M, quoteDecimals: 6, totalSupplyRaw: SUPPLY_1B });
    assert.ok(c.hasPrice);
    assert.ok(c.price.startsWith("0.000000001190476190"));
    assert.equal(formatPriceHuman(c.price), "0.0₈119");
    assert.ok(c.fdv.startsWith("1.190476"));
  });
  it("1 USDC / 1B tokens = 0.000000001 USDC", () => {
    const c = fairClearingPrice({ raisedRaw: "1000000", poolAllocationRaw: SUPPLY_1B, quoteDecimals: 6 });
    assert.equal(c.price, "0.000000001");
    assert.equal(formatPriceHuman(c.price), "0.0₈1");
  });
  it("0.01 SOL / 1B tokens uses 9-decimal SOL units", () => {
    const c = fairClearingPrice({ raisedRaw: "10000000", poolAllocationRaw: SUPPLY_1B, quoteDecimals: 9 });
    assert.equal(c.price, "0.00000000001");
    assert.equal(formatPriceHuman(c.price), "0.0₁₀1");
  });
  it("1000 SOL / 1B tokens", () => {
    const c = fairClearingPrice({ raisedRaw: "1000000000000", poolAllocationRaw: SUPPLY_1B, quoteDecimals: 9, totalSupplyRaw: SUPPLY_1B });
    assert.equal(c.price, "0.000001");
    assert.equal(formatPriceHuman(c.price), "0.0₅1");
    assert.equal(Number(c.fdv), 1000);
  });
  it("USDC and SOL quotes are scaled by their own decimals", () => {
    const usdc = fairClearingPrice({ raisedRaw: "1000000", poolAllocationRaw: SUPPLY_1B, quoteDecimals: 6 });
    const sol = fairClearingPrice({ raisedRaw: "1000000000", poolAllocationRaw: SUPPLY_1B, quoteDecimals: 9 });
    assert.equal(usdc.price, sol.price);
  });
  it("zero-deposit pools have no price", () => {
    const c = fairClearingPrice({ raisedRaw: "0", poolAllocationRaw: POOL_840M, quoteDecimals: 9 });
    assert.equal(c.hasPrice, false);
    assert.equal(c.price, "0");
    assert.equal(fairClearingPrice({ raisedRaw: null, poolAllocationRaw: null, quoteDecimals: 6 }).hasPrice, false);
  });
  it("formats normal and tiny prices without exponents or collapsed zeros", () => {
    assert.equal(formatPriceHuman(0.0123), "0.0123");
    assert.equal(formatPriceHuman(0.0001234), "0.0001234");
    assert.equal(formatPriceHuman(1.5e-9), "0.0₈15");
    assert.equal(formatPriceHuman(1.2e-11), "0.0₁₀12");
    assert.equal(formatPriceHuman(1234.5678), "1,234.57");
    assert.equal(formatPriceExact(1.5e-9), "0.0000000015");
    assert.ok(!formatPriceHuman(1e-9).includes("e"));
  });
  it("USD conversion: USDC ~ $1, SOL uses SOL/USD", () => {
    assert.equal(quoteToUsd("0.000000001", "USDC", null), 1e-9);
    assert.ok(Math.abs((quoteToUsd(0.000001, "SOL", 200) ?? 0) - 0.0002) < 1e-15);
    assert.equal(quoteToUsd(0.000001, "SOL", null), null);
    assert.equal(formatUsdPrice(quoteToUsd("0.000000001190476", "USDC", null)), "$0.0₈119");
  });
});

describe("Fair launch split math & Raydium graduation invariant", () => {
  it("allocations sum to 100% (1B supply) and satisfy LP >= 95% * buyer tokens", () => {
    assert.equal(FAIR_POOL_PCT + FAIR_LP_PCT + FAIR_CREATOR_PCT, 100);
    assert.equal(
      FAIR_POOL_ALLOCATION_RAW + FAIR_LP_ALLOCATION_RAW + FAIR_CREATOR_ALLOCATION_RAW,
      FAIR_TOTAL_SUPPLY_RAW,
    );
    assert.equal(
      isFairAllocationGraduatable({
        poolAllocationRaw: FAIR_POOL_ALLOCATION_RAW,
        lpAllocationRaw: FAIR_LP_ALLOCATION_RAW,
        quoteToLpBps: FAIR_SOL_TO_LP_BPS,
      }),
      true,
    );
  });

  it("rejects the legacy 84/15 split where 95% * 840M = 798M > 150M LP", () => {
    assert.equal(
      isFairAllocationGraduatable({
        poolAllocationRaw: BigInt(840_000_000) * BigInt(1_000_000_000),
        lpAllocationRaw: BigInt(150_000_000) * BigInt(1_000_000_000),
        quoteToLpBps: FAIR_SOL_TO_LP_BPS,
      }),
      false,
    );
  });
});
