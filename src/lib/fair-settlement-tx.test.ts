/** Unit tests for the Fair / Genesis settlement gate (canTriggerFairSettlement). Offline. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canTriggerFairSettlement, fairSettlementBlockReason } from "./fair-settlement-tx";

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

  it("is true when phase is ended and nowSecs >= claimEndTs and not graduated", () => {
    assert.equal(canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END, raydiumGraduated: false }, CLAIM_END), true);
    assert.equal(canTriggerFairSettlement({ phase: "ended", claimEndTs: CLAIM_END }, CLAIM_END + 500), true);
    assert.equal(canTriggerFairSettlement({ phase: "ended" }, CLAIM_END), true);
  });

  it("is true when the cached phase is still claiming but the live clock passed claimEndTs", () => {
    assert.equal(canTriggerFairSettlement({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END), true);
    assert.equal(canTriggerFairSettlement({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END + 5), true);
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
  it("explains early, graduated and allowed states", () => {
    assert.equal(fairSettlementBlockReason({ phase: "claiming", claimEndTs: CLAIM_END }, CLAIM_END - 1), "Settlement opens after the claim window ends.");
    assert.equal(fairSettlementBlockReason({ phase: "transitioning", claimEndTs: CLAIM_END }, CLAIM_END - 100), "Settlement opens after the claim window ends.");
    assert.equal(fairSettlementBlockReason({ phase: "ended", claimEndTs: CLAIM_END, raydiumGraduated: true }, CLAIM_END + 1), "This pool has already been settled.");
    assert.equal(fairSettlementBlockReason({ phase: "ended", claimEndTs: CLAIM_END }, CLAIM_END), null);
  });
});
