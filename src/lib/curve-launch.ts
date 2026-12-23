/**
 * Bonding-curve ("curve") token launches on Meteora Dynamic Bonding Curve.
 *
 * Client-safe: constants + transaction verification only (no SDK import), so
 * /curve, /token and the API share one source of truth for the partner config.
 * Jupiter tags DBC tokens by this config key (`partnerConfig`), and partner
 * trading fees go to the config's fee claimer (sol.new's fee vault).
 *
 * Launches are sponsored: sol.new's dev wallet (devWk…) is fee payer and pays
 * all rent; the creator only signs as pool creator and is never writable, so
 * a launch costs the creator 0 SOL.
 */
import { PublicKey, SystemProgram, type Transaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  COMPUTE_BUDGET_PROGRAM_ID,
  MAX_USER_PRIORITY_FEE_LAMPORTS,
  METADATA_PROGRAM_ID,
  TxVerifyError,
  WSOL_MINT_ADDRESS,
} from "@/lib/verify-tx";

/** Meteora Dynamic Bonding Curve program (same id on mainnet and devnet). */
export const DBC_PROGRAM_ID = new PublicKey("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
/**
 * sol.new's DBC partner configs. Fee claimer + leftover receiver: sol.new fee vault Deqi6C…btxW
 * (Squads v4 vault 0 of multisig 5D11hk…QjrZ).
 * v3 (Dec 2026, tx 3NF6jb…afYs): 10%→1% exponential anti-sniper curve fee over 60s (100% to sol.new,
 * 0% creator), 42.069 SOL graduation to Meteora DAMM v2 (100 bps, SOL-only), 2% migration fee (100%
 * to sol.new), 69M / 69-day creator vest with 7-day cliff, 100% permanently locked LP to sol.new.
 * New launches use v3 only.
 */
export const DBC_PARTNER_CONFIG_MAINNET = new PublicKey("7p11CRFdqEWodJxkG9AJguy9fFPpoWYpcnL1jRG2Qpoz");
/** v2 (Dec 2026, tx 3jwWfK…25aJ): 1% trading fee, 50% to creators, 69.73 SOL graduation. Legacy only. */
export const DBC_PARTNER_CONFIG_MAINNET_V2 = new PublicKey("7GtJJT6zAo3XP5uFLNWvGXnbMhUHizMTNbaWtavTU3FV");
/** v1 (May 2026): 1% trading fee, 0% to creators, 69.73 SOL graduation. Legacy only. */
export const DBC_PARTNER_CONFIG_MAINNET_V1 = new PublicKey("8G4yr6Q7wHvpRBGj1u9ZisY9Q95HNAxBQknaqUNanpvA");
export const DBC_PARTNER_CONFIG_DEVNET = new PublicKey("QfakkckSG6L7hkuxiDQRWF7AW26MmrxBqgvMMmMzc3H");
export const dbcPartnerConfig = (network: string): PublicKey =>
  network === "devnet" ? DBC_PARTNER_CONFIG_DEVNET : DBC_PARTNER_CONFIG_MAINNET;

/** Config v3 migrationQuoteThreshold is 42.069 SOL. */
export const CURVE_GRADUATION_SOL = 42.069;
/** sol.new's sponsor (dev wallet, MINT_DEV_KEYPAIR): fee payer + rent payer for every curve launch. */
export const CURVE_SPONSOR = new PublicKey("devWkQkd657QJzCw9HFGDEwjvU8ufV96QruYZNYKjDg");
/** What the creator pays to launch: nothing, sol.new sponsors it. */
export const CURVE_LAUNCH_SOL = 0;
/** Simulated sponsor spend on mainnet (Dec 2026): ~0.0154 SOL rent + fees. Shown rounded up. */
export const CURVE_SPONSOR_COST_SOL = 0.016;
/** Refuse to sign a launch whose simulated cost to the sponsor exceeds this. */
export const CURVE_MAX_SPEND_LAMPORTS = 30_000_000;
/** Trading fee on the curve (config v3): 10%→1% anti-sniper over 60s, 100% to sol.new (0% creator). */
export const CURVE_TRADING_FEE_PCT = 1;
export const CURVE_ANTI_SNIPER_START_FEE_PCT = 10;
export const CURVE_ANTI_SNIPER_DURATION_SEC = 60;
export const CURVE_CREATOR_FEE_SHARE_PCT = 0;
export const CURVE_MIGRATION_FEE_PCT = 2;
export const CURVE_CREATOR_VEST_CLIFF_DAYS = 7;

/** initialize_virtual_pool_with_spl_token */
export const DBC_INIT_SPL_POOL_DISC = "8c55d7b06636684f";

const hex = (d: Uint8Array) => Array.from(d.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
function bad(reason: string): never {
  throw new TxVerifyError(reason);
}

export type CurveExpect = {
  user: string | PublicKey;
  mint: string | PublicKey;
  pool: string | PublicKey;
  config?: string | PublicKey;
  /** Fee + rent payer. Defaults to sol.new's sponsor. */
  sponsor?: string | PublicKey;
  /**
   * Self-funded fallback: free launches paused, so YOUR wallet is fee + rent
   * payer and pays the network rent. sol.new's sponsor must not be involved.
   */
  selfFunded?: boolean;
};

/**
 * Check a server-built curve launch before the user signs it: only compute
 * budget + one DBC pool init, sol.new's sponsor pays (fee + rent), the user is
 * creator and never writable (so the launch can't cost them anything), our
 * current partner config, the mint/pool the server reported, SOL as quote,
 * and no signers besides sponsor, user and mint.
 */
export function verifyCurveTx(tx: Transaction, expect: CurveExpect): void {
  const pk = (k: string | PublicKey) => (typeof k === "string" ? new PublicKey(k) : k);
  const user = pk(expect.user);
  const mint = pk(expect.mint);
  const pool = pk(expect.pool);
  const config = pk(expect.config ?? DBC_PARTNER_CONFIG_MAINNET);
  const sponsor = pk(expect.sponsor ?? CURVE_SPONSOR);
  if (sponsor.equals(user)) bad("the sponsor and your wallet are the same.");
  const selfFunded = expect.selfFunded === true;
  // Who pays fee + rent: sol.new's sponsor normally, your own wallet when self-funded.
  const rentPayer = selfFunded ? user : sponsor;
  if (selfFunded) {
    if (!tx.feePayer || !tx.feePayer.equals(user)) bad("the fee payer is not your wallet.");
  } else if (!tx.feePayer || !tx.feePayer.equals(sponsor)) bad("the fee payer is not sol.new's sponsor.");

  let init = 0;
  let cuLimit: number | null = null;
  let cuPrice: bigint | null = null;
  for (const ix of tx.instructions) {
    const d = ix.data;
    if (ix.programId.equals(COMPUTE_BUDGET_PROGRAM_ID)) {
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (d[0] === 2 && d.length === 5 && cuLimit === null) cuLimit = v.getUint32(1, true);
      else if (d[0] === 3 && d.length === 9 && cuPrice === null) cuPrice = v.getBigUint64(1, true);
      else bad("it has an unexpected compute-budget instruction.");
      continue;
    }
    if (!ix.programId.equals(DBC_PROGRAM_ID)) {
      const id = ix.programId.toBase58();
      bad(`it calls a program that a curve launch never uses (${id.slice(0, 4)}…${id.slice(-4)}).`);
    }
    if (hex(d) !== DBC_INIT_SPL_POOL_DISC) bad("it has a curve instruction this page never uses.");
    const k = ix.keys.map((x) => x.pubkey);
    // config, pool_authority, creator, base_mint, quote_mint, pool, base_vault, quote_vault,
    // mint_metadata, metadata_program, payer, token_quote_program, token_program, system, event_authority, program
    if (k.length < 16) bad("it has a malformed curve instruction.");
    if (!k[0]!.equals(config)) bad("it uses a different launch config than sol.new's.");
    if (!k[2]!.equals(user)) bad("the curve would not be created by your wallet.");
    if (!k[10]!.equals(rentPayer)) bad(selfFunded ? "the curve rent would not be paid by your wallet." : "the curve would not be paid for by sol.new.");
    if (!k[3]!.equals(mint)) bad("it creates a different token than the one prepared.");
    if (!k[4]!.equals(WSOL_MINT_ADDRESS)) bad("the curve is not priced in SOL.");
    if (!k[5]!.equals(pool)) bad("the pool address does not match.");
    if (!k[9]!.equals(METADATA_PROGRAM_ID) || !k[12]!.equals(TOKEN_PROGRAM_ID) || !k[13]!.equals(SystemProgram.programId)) {
      bad("it has unexpected programs inside the curve instruction.");
    }
    init++;
  }
  if (init !== 1) bad("it does not have exactly one curve launch.");
  if (cuLimit !== null && cuLimit > 1_400_000) bad("it asks for too much compute.");
  const units = BigInt(cuLimit ?? 1_400_000);
  const prio = cuPrice === null ? BigInt(0) : (units * cuPrice + BigInt(999_999)) / BigInt(1_000_000);
  if (prio > MAX_USER_PRIORITY_FEE_LAMPORTS) bad("it carries an unreasonably high priority fee.");

  const msg = tx.compileMessage();
  const signers = msg.accountKeys.slice(0, msg.header.numRequiredSignatures);
  if (selfFunded) {
    if (signers.length !== 2 || !signers[0]!.equals(user) || !signers.some((s) => s.equals(mint))) {
      bad("it needs signatures from accounts other than your wallet and the new token.");
    }
    // sol.new's sponsor must not sign or be debited: it may not be writable at all.
    const sponsorIdx = msg.accountKeys.findIndex((a) => a.equals(sponsor));
    if (sponsorIdx >= 0 && (sponsorIdx < msg.header.numRequiredSignatures || msg.isAccountWritable(sponsorIdx))) {
      bad("it involves sol.new's sponsor in a launch you pay for.");
    }
    return;
  }
  if (
    signers.length !== 3 ||
    !signers[0]!.equals(sponsor) ||
    !signers.some((s) => s.equals(user)) ||
    !signers.some((s) => s.equals(mint))
  ) {
    bad("it needs signatures from accounts other than sol.new, your wallet and the new token.");
  }
  const userIdx = msg.accountKeys.findIndex((a) => a.equals(user));
  if (userIdx < 0 || msg.isAccountWritable(userIdx)) bad("it could spend from your wallet.");
}
