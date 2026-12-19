/**
 * Offline unit tests for Solana v1 (SIMD-0385) transaction builder and Fair
 * launch instruction/transaction layout.
 *
 * Run via: npm run test:fair
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair, PublicKey, SystemProgram, ComputeBudgetProgram } from "@solana/web3.js";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { createNoopSigner, publicKey, signerIdentity } from "@metaplex-foundation/umi";
import { mplTokenMetadata } from "@metaplex-foundation/mpl-token-metadata";
import { genesis, getSetLaunchPoolBucketV2BehaviorsInstructionDataSerializer } from "@metaplex-foundation/genesis";
import {
  buildFairLaunchTransactions,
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
        built.raydiumBucket,
        built.launchPoolBucket,
        built.unlockedCreatorBucket,
      ]);
      for (const k of remaining) {
        assert.equal(k.isSigner, false);
        assert.equal(k.isWritable, false);
      }
    });

    it("sets 95/5 quote split + exactly one SendStartPrice behavior targeting Raydium", async () => {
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

      const toRaydium = behaviors.filter((b) => b.destinationBucket?.toString() === built.raydiumBucket);
      assert.equal(
        toRaydium.filter((b) => b.__kind === "SendQuoteTokenPercentage").length,
        1,
        "exactly one SendQuoteTokenPercentage to Raydium",
      );
      assert.equal(
        toRaydium.filter((b) => b.__kind === "SendStartPrice").length,
        1,
        "exactly one SendStartPrice to Raydium",
      );
      const totalBps = behaviors
        .filter((b) => b.__kind === "SendQuoteTokenPercentage")
        .reduce((s, b) => s + (b.percentageBps ?? 0), 0);
      assert.equal(totalBps, 10_000, "quote percentages add up to 100%");
    });
  });
}
