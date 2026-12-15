/**
 * Server-only builder for a DBC curve launch (create token + bonding-curve pool
 * in one tx). The creator is fee payer and pool creator; only the mint keypair
 * signs server-side.
 */
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { WSOL_MINT_ADDRESS } from "@/lib/verify-tx";

export const CURVE_CU_LIMIT = 150_000;
export const CURVE_CU_PRICE_MICROLAMPORTS = 50_000;

export async function buildCurveLaunchTx(opts: {
  connection: Connection;
  config: PublicKey;
  mint: Keypair;
  creator: PublicKey;
  name: string;
  symbol: string;
  uri: string;
}): Promise<{ tx: Transaction; pool: PublicKey; blockhash: string; lastValidBlockHeight: number }> {
  const client = new DynamicBondingCurveClient(opts.connection, "confirmed");
  const createTx: Transaction = await client.pool.createPool({
    config: opts.config,
    baseMint: opts.mint.publicKey,
    name: opts.name,
    symbol: opts.symbol,
    uri: opts.uri,
    payer: opts.creator,
    poolCreator: opts.creator,
  });
  const { blockhash, lastValidBlockHeight } = await opts.connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: opts.creator, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: CURVE_CU_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CURVE_CU_PRICE_MICROLAMPORTS }),
    ...createTx.instructions,
  );
  const pool = deriveDbcPoolAddress(WSOL_MINT_ADDRESS, opts.mint.publicKey, opts.config);
  return { tx, pool, blockhash, lastValidBlockHeight };
}
