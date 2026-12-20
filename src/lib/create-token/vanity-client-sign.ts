import { PublicKey } from "@solana/web3.js";
import { markAnyVanityUsed, releaseAnyVanity, reserveCategoryVanity } from "@/lib/create-token/vanity";

/**
 * Server-side vanity mint signing for launch types whose mint keypair is
 * otherwise generated in the browser (Meteora / Genesis on /token).
 *
 * The browser reserves a style, receives only the mint PUBLIC key, builds its
 * transaction with that mint, and asks the server to add the mint signature.
 * The secret key never leaves the server. A reservation id is an unguessable
 * UUID. The server only signs a transaction that creates exactly that mint.
 */

export { loadReservedVanityKeypair } from "@/lib/create-token/vanity";

export async function reserveVanityForClient(
  category: string,
  reservationId: string,
  isUsedOnChain: (pk: string) => Promise<boolean>,
): Promise<string> {
  const kp = await reserveCategoryVanity(category, reservationId, isUsedOnChain);
  return kp.publicKey.toBase58();
}

export { markAnyVanityUsed, releaseAnyVanity };

const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/** Programs allowed in a browser-built launch tx that the mint co-signs. */
export const LAUNCH_PROGRAM_ALLOWLIST = new Set<string>([
  SYSTEM_PROGRAM,
  "ComputeBudget111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
  "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", // Meteora Dynamic Bonding Curve
  "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B", // Metaplex Genesis
]);

export type DecodedIx = { programId: string; keys: string[]; data: Uint8Array };

const u32le = (d: Uint8Array) => d[0]! | (d[1]! << 8) | (d[2]! << 16) | ((d[3]! << 24) >>> 0);

const DBC_PROGRAM = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const GENESIS_PROGRAM = "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B";
/** Anchor discriminator of Meteora DBC initialize_virtual_pool_with_spl_token. */
const DBC_INIT_SPL_DISC = "8c55d7b06636684f";
/** Metaplex Genesis initializeV2 discriminator. */
const GENESIS_INIT_V2_DISC = 42;

const hex = (d: Uint8Array) => Array.from(d.subarray(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Accept only a token-launch transaction that creates exactly the reserved mint:
 *  - the mint is a required signer, but NOT the fee payer;
 *  - the mint is created by exactly one recognised launch instruction:
 *      * System CreateAccount (0) / CreateAccountWithSeed (3), funded by someone else, or
 *      * Meteora DBC initialize_virtual_pool_with_spl_token, or
 *      * Metaplex Genesis initializeV2,
 *    each listing the reserved mint among its accounts;
 *  - no System instruction creates any OTHER new account that is a signer, and
 *    the mint is never the source (first account) of a System instruction;
 *  - every instruction belongs to a known launch program (allowlist).
 */
export function validateMintCreationTx(
  ixs: DecodedIx[],
  signerKeys: string[],
  feePayer: string,
  mint: string,
): { ok: true } | { ok: false; error: string } {
  if (!signerKeys.includes(mint)) return { ok: false, error: "The reserved mint must sign this transaction." };
  if (feePayer === mint) return { ok: false, error: "The reserved mint cannot be the fee payer." };
  let creates = 0;
  for (const ix of ixs) {
    if (!LAUNCH_PROGRAM_ALLOWLIST.has(ix.programId)) {
      return { ok: false, error: "This transaction calls a program that isn't part of a token launch." };
    }
    if (ix.programId === SYSTEM_PROGRAM) {
      if (ix.keys[0] === mint) return { ok: false, error: "The reserved mint cannot be the source of a System instruction." };
      if (ix.data.length < 4) continue;
      const kind = u32le(ix.data);
      if (kind === 0 || kind === 3) {
        const created = ix.keys[1];
        if (created === mint) creates++;
        else if (created && signerKeys.includes(created)) {
          return { ok: false, error: "This transaction creates another signing account." };
        }
      }
    } else if (ix.programId === DBC_PROGRAM && hex(ix.data) === DBC_INIT_SPL_DISC && ix.keys.includes(mint)) {
      creates++;
    } else if (ix.programId === GENESIS_PROGRAM && ix.data[0] === GENESIS_INIT_V2_DISC && ix.keys.includes(mint)) {
      creates++;
    }
  }
  if (creates !== 1) return { ok: false, error: "This transaction does not create the reserved token mint." };
  return { ok: true };
}

/** Back-compat boolean wrapper. */
export function txCreatesMint(ixs: DecodedIx[], signerKeys: string[], mint: string, feePayer = signerKeys[0] ?? ""): boolean {
  return validateMintCreationTx(ixs, signerKeys, feePayer, mint).ok;
}

export function isPubkeyString(v: unknown): v is string {
  if (typeof v !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return false;
  try {
    new PublicKey(v);
    return true;
  } catch {
    return false;
  }
}
