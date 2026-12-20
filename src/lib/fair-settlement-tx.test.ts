/** Unit tests for the Fair / Genesis settlement & Raydium graduation logic. Offline. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { generateSigner, signerIdentity } from "@metaplex-foundation/umi";
import {
  genesis,
  graduateToRaydiumCpmmV2InstructionDiscriminator,
  RAYDIUM_CP_SWAP_PROGRAM_ID_MAINNET,
  RAYDIUM_CP_SWAP_PROGRAM_ID_DEVNET,
} from "@metaplex-foundation/genesis";
import {
  buildFairGraduationTx,
  canGraduateFairPool,
  canTriggerFairSettlement,
  computeRaydiumGraduationBlockedReason,
  fairGraduationBlockReason,
  fairSettlementBlockReason,
} from "./fair-settlement-tx";
import {
  FAIR_LP_ALLOCATION_RAW,
  FAIR_POOL_ALLOCATION_RAW,
  FAIR_SOL_TO_LP_BPS,
  USDC_MINT_MAINNET,
} from "./fair-launch";

const CLAIM_END = 1_800_000_000;

describe("canTriggerFairSettlement", () => {
  it("is false during upcoming, depositing, transitioning and claiming", () => {
    for (const phase of ["upcoming", "depositing", "transitioning", "claiming", "unknown"]) {
      assert.equal(canTriggerFairSettlement({ phase, claimEndTs: CLAIM_END }, CLAIM_END - 3600), false, phase);
    }
  });

  it("is false while claiming even 1 second before claimEndTs", () => {
    assert.equal(canTriggerFairSettlement({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END - 1), false);
  });

  it("is false during transitioning even if claimEndTs is absent", () => {
    assert.equal(canTriggerFairSettlement({ phase: "transitioning" }, CLAIM_END + 10), false);
  });

  it("is true when phase is ended and nowSecs >= claimEndTs and not triggered or graduated", () => {
    assert.equal(
      canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END, settlementTriggered: false, raydiumGraduated: false }, CLAIM_END),
      true,
    );
    assert.equal(canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END }, CLAIM_END + 500), true);
    assert.equal(canTriggerFairSettlement({ phase: "ended" }, CLAIM_END), true);
  });

  it("is true when the cached phase is still claiming but the live clock passed claimEndTs", () => {
    assert.equal(canTriggerFairSettlement({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END), true);
    assert.equal(canTriggerFairSettlement({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END + 5), true);
  });

  it("is false once settlementTriggered is true (prevents no-op clicks)", () => {
    assert.equal(
      canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END, settlementTriggered: true, raydiumGraduated: false }, CLAIM_END + 100),
      false,
    );
  });

  it("is false when raydiumGraduated is true even after phase ended", () => {
    assert.equal(canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END, raydiumGraduated: true }, CLAIM_END + 1), false);
    assert.equal(canTriggerFairSettlement({ phase: "claiming", claimEndTs: CLAIM_END, raydiumGraduated: true }, CLAIM_END + 1), false);
  });

  it("is false if nowSecs < claimEndTs even when the cached phase is stale ended", () => {
    assert.equal(canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END }, CLAIM_END - 1), false);
  });
});

describe("fairSettlementBlockReason", () => {
  it("explains early, already-triggered, graduated and allowed states", () => {
    assert.equal(fairSettlementBlockReason({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END - 1), "Settlement opens after the claim window ends.");
    assert.equal(fairSettlementBlockReason({ phase: "transitioning", claimEndTs: CLAIM_END }, CLAIM_END - 100), "Settlement opens after the claim window ends.");
    assert.equal(
      fairSettlementBlockReason({ phase: "ended", claimEndTs: CLAIM_END, settlementTriggered: true, raydiumGraduated: false }, CLAIM_END + 1),
      "Settlement has already been triggered — proceed to Raydium LP creation.",
    );
    assert.equal(
      fairSettlementBlockReason({ phase: "ended", claimEndTs: CLAIM_END, raydiumGraduated: true }, CLAIM_END + 1),
      "This pool has already graduated to Raydium.",
    );
    assert.equal(fairSettlementBlockReason({ phase: "ended", claimEndTs: CLAIM_END }, CLAIM_END), null);
  });
});

describe("canGraduateFairPool & fairGraduationBlockReason", () => {
  it("is true only when settlementTriggered && !raydiumGraduated && !raydiumGraduationBlockedReason", () => {
    assert.equal(canGraduateFairPool({ phase: "ended", settlementTriggered: true, raydiumGraduated: false, raydiumGraduationBlockedReason: null }), true);
    assert.equal(canGraduateFairPool({ phase: "ended", settlementTriggered: false, raydiumGraduated: false }), false);
    assert.equal(canGraduateFairPool({ phase: "ended", settlementTriggered: true, raydiumGraduated: true }), false);
    assert.equal(
      canGraduateFairPool({ phase: "ended", settlementTriggered: true, raydiumGraduated: false, raydiumGraduationBlockedReason: "legacy split" }),
      false,
    );
  });

  it("explains graduation block reasons clearly", () => {
    assert.equal(
      fairGraduationBlockReason({ phase: "ended", settlementTriggered: true, raydiumGraduated: false, raydiumGraduationBlockedReason: null }),
      null,
    );
    assert.equal(
      fairGraduationBlockReason({ phase: "ended", settlementTriggered: false, raydiumGraduated: false }),
      "Trigger settlement first to route funds to the Raydium LP bucket.",
    );
    assert.equal(
      fairGraduationBlockReason({ phase: "ended", settlementTriggered: true, raydiumGraduated: true }),
      "This pool has already graduated to Raydium.",
    );
    assert.equal(
      fairGraduationBlockReason({ phase: "ended", settlementTriggered: true, raydiumGraduated: false, raydiumGraduationBlockedReason: "blocked reason" }),
      "blocked reason",
    );
  });
});

describe("computeRaydiumGraduationBlockedReason", () => {
  it("detects legacy 84/15 pool (FA1RAeQg…nLAU: 150M LP vs 798M required)", () => {
    const reason = computeRaydiumGraduationBlockedReason({
      settlementTriggered: true,
      raydiumGraduated: false,
      lpBaseAllocationRaw: "150000000000000000", // 150M
      quoteInSignerRaw: "2850000", // 2.85 USDC
      priceNumeratorRaw: "840000000000000000", // 840M
      priceDenominatorRaw: "3000000", // 3.00 USDC
      baseDecimals: 9,
    });
    assert.ok(reason, "should return a block reason");
    assert.match(reason, /150M/);
    assert.match(reason, /798M/);
  });

  it("returns null for the new 50/47.5 split across normal and odd deposit totals", () => {
    for (const totalRaised of [BigInt(3_000_000), BigInt(100_000_000_000), BigInt(7), BigInt(999)]) {
      const quoteInSigner = (totalRaised * BigInt(FAIR_SOL_TO_LP_BPS)) / BigInt(10_000);
      const reason = computeRaydiumGraduationBlockedReason({
        settlementTriggered: true,
        raydiumGraduated: false,
        lpBaseAllocationRaw: FAIR_LP_ALLOCATION_RAW,
        quoteInSignerRaw: quoteInSigner,
        priceNumeratorRaw: FAIR_POOL_ALLOCATION_RAW,
        priceDenominatorRaw: totalRaised,
        baseDecimals: 9,
      });
      assert.equal(reason, null, `totalRaised=${totalRaised.toString()}`);
    }
  });

  it("blocks when 0 quote was routed to Raydium", () => {
    const reason = computeRaydiumGraduationBlockedReason({
      settlementTriggered: true,
      raydiumGraduated: false,
      lpBaseAllocationRaw: FAIR_LP_ALLOCATION_RAW,
      quoteInSignerRaw: BigInt(0),
      priceNumeratorRaw: FAIR_POOL_ALLOCATION_RAW,
      priceDenominatorRaw: BigInt(0),
    });
    assert.ok(reason);
    assert.match(reason, /No raised quote funds/);
  });

  it("returns null before settlement is triggered or after graduation", () => {
    assert.equal(
      computeRaydiumGraduationBlockedReason({
        settlementTriggered: false,
        raydiumGraduated: false,
        lpBaseAllocationRaw: "150000000000000000",
        quoteInSignerRaw: "2850000",
        priceNumeratorRaw: "840000000000000000",
        priceDenominatorRaw: "3000000",
      }),
      null,
    );
    assert.equal(
      computeRaydiumGraduationBlockedReason({
        settlementTriggered: true,
        raydiumGraduated: true,
        lpBaseAllocationRaw: "150000000000000000",
        quoteInSignerRaw: "2850000",
        priceNumeratorRaw: "840000000000000000",
        priceDenominatorRaw: "3000000",
      }),
      null,
    );
  });
});

describe("buildFairGraduationTx", () => {
  it("builds a compute-budget + graduateToRaydiumCpmmV2 tx with payer signer and Raydium program", async () => {
    const umi = createUmi("http://127.0.0.1:8899").use(genesis());
    const payer = generateSigner(umi);
    umi.use(signerIdentity(payer));
    const genesisAccount = generateSigner(umi).publicKey;
    const raydiumBucket = generateSigner(umi).publicKey;
    const baseMint = generateSigner(umi).publicKey;

    const mainnetTx = await buildFairGraduationTx(umi, {
      genesisAccount: genesisAccount.toString(),
      raydiumBucket: raydiumBucket.toString(),
      baseMint: baseMint.toString(),
      quoteMint: USDC_MINT_MAINNET,
      network: "mainnet",
    });

    const ixs = mainnetTx.getInstructions();
    assert.equal(ixs.length, 2, "setComputeUnitLimit + graduateToRaydiumCpmmV2");
    assert.equal(ixs[0].programId.toString(), "ComputeBudget111111111111111111111111111111");
    const gradIx = ixs[1];
    assert.equal(gradIx.programId.toString(), "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B");
    assert.equal(gradIx.data[0], graduateToRaydiumCpmmV2InstructionDiscriminator);
    const keyStrs = gradIx.keys.map((k) => k.pubkey.toString());
    assert.ok(keyStrs.includes(RAYDIUM_CP_SWAP_PROGRAM_ID_MAINNET.toString()), "mainnet Raydium CP-Swap program");
    assert.ok(keyStrs.includes(USDC_MINT_MAINNET), "USDC quote mint");
    const payerMeta = gradIx.keys.find((k) => k.pubkey.toString() === payer.publicKey.toString());
    assert.ok(payerMeta?.isSigner && payerMeta?.isWritable, "payer must be writable signer");

    const devnetTx = await buildFairGraduationTx(umi, {
      genesisAccount: genesisAccount.toString(),
      raydiumBucket: raydiumBucket.toString(),
      baseMint: baseMint.toString(),
      network: "devnet",
    });
    const devnetKeys = devnetTx.getInstructions()[1].keys.map((k) => k.pubkey.toString());
    assert.ok(devnetKeys.includes(RAYDIUM_CP_SWAP_PROGRAM_ID_DEVNET.toString()), "devnet Raydium CP-Swap program");
  });
});
