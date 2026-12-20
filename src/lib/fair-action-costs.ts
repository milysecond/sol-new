/**
 * Estimated SOL cost of Fair / Genesis pool actions.
 *
 * Measured on mainnet (20 Dec 2026):
 *  - claimLaunchPoolV2 from GX8v…mF3c on FA1RgQA1…: simulation payer delta -5,000 lamports
 *    (base token ATA already existed; deposit PDA rent 597,400 is NOT refunded on claim).
 *  - ClaimUnlockedV2 (creator 1%) tx 4AofUz…: created the recipient base ATA with 754,475 lamports rent.
 *  - triggerBehaviorsV2 simulation (with destination bucket pairs) on both live pools: payer delta -5,000
 *    lamports; it only moves quote tokens between existing bucket accounts (no rent, no DEX fee).
 *  - getMinimumBalanceForRentExemption(165) = 754,475 lamports (SPL token account / ATA).
 */
export const SOLANA_BASE_TX_FEE_LAMPORTS = 5_000;
export const SPL_TOKEN_ACCOUNT_RENT_LAMPORTS = 754_475;
/**
 * Meteora DAMM v2 (cp-amm) pool creation + permanent LP lock rent & fees (~0.02 SOL,
 * sponsored by sol.new's settlement wallet during atomic graduation).
 */
export const METEORA_GRADUATION_COST_LAMPORTS = 20_000_000;
/**
 * Legacy Raydium CPMM pool creation via graduateToRaydiumCpmmV2 when deferPoolCreationCost is true:
 * Raydium create-pool fee (0.15 SOL) + poolState/lpMint/vaults/observation/ATA rent (~0.0156 SOL)
 * ≈ 0.1656 SOL measured on mainnet (rounded up to ~0.17 SOL for display, 0.175 SOL balance check).
 */
export const RAYDIUM_GRADUATION_COST_LAMPORTS = 170_000_000;
export const RAYDIUM_GRADUATION_MIN_BALANCE_SOL = 0.175;

export interface FairActionCost {
  lamports: number;
  sol: number;
}

function cost(lamports: number): FairActionCost {
  return { lamports, sol: lamports / 1e9 };
}

/**
 * Buyer claim (claimLaunchPoolV2) or creator claim (claimUnlockedV2):
 * base tx fee + base-token ATA rent if the recipient doesn't have that token account yet.
 * `hasBaseAta = null` means unknown (not connected / still checking) -> assume ATA creation (upper bound).
 */
export function estimateFairClaimCost(hasBaseAta: boolean | null): FairActionCost & { includesAtaRent: boolean } {
  const includesAtaRent = hasBaseAta !== true;
  return {
    ...cost(SOLANA_BASE_TX_FEE_LAMPORTS + (includesAtaRent ? SPL_TOKEN_ACCOUNT_RENT_LAMPORTS : 0)),
    includesAtaRent,
  };
}

/** Trigger settlement (triggerBehaviorsV2): just the base transaction fee. */
export function estimateFairSettlementCost(): FairActionCost {
  return cost(SOLANA_BASE_TX_FEE_LAMPORTS);
}

/**
 * Graduate to DEX LP:
 *  - "meteora" (default for new Fair launches): Meteora DAMM v2 pool creation + permanent lock (~0.02 SOL).
 *  - "raydium" (legacy Raydium CPMM pools): Raydium pool creation fee + rent (~0.17 SOL).
 */
export function estimateFairGraduationCost(dex: "meteora" | "raydium" = "raydium"): FairActionCost {
  return cost(dex === "meteora" ? METEORA_GRADUATION_COST_LAMPORTS : RAYDIUM_GRADUATION_COST_LAMPORTS);
}

export function formatSolCost(sol: number): string {
  return sol.toFixed(sol < 0.0001 ? 6 : 5).replace(/0+$/, "").replace(/\.$/, "") + " SOL";
}
