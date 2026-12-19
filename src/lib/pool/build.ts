/**
 * Server-only Meteora DAMM v2 (cp-amm) pool builder.
 * Uses @meteora-ag/cp-amm-sdk createCustomPool — user pays rent + liquidity.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
  ComputeBudgetProgram,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getMint,
  createCloseAccountInstruction,
  unpackAccount,
} from "@solana/spl-token";
import BN from "bn.js";
import {
  CpAmm,
  MIN_SQRT_PRICE,
  MAX_SQRT_PRICE,
  CollectFeeMode,
  ActivationType,
  getBaseFeeParams,
  getDynamicFeeParams,
  getPriceFromSqrtPrice,
  BaseFeeMode,
  type PoolFeesParams,
} from "@meteora-ag/cp-amm-sdk";
import {
  QUOTES,
  WSOL_MINT,
  USDC_MINT,
  type QuoteSymbol,
  type FeeTierBps,
  balanceError,
  deriveCustomizablePool,
  formatRaw,
} from "./damm";

export const POOL_CU_LIMIT = 250_000;
export const POOL_CU_PRICE_MICROLAMPORTS = 50_000;

export type BuildPoolArgs = {
  conn: Connection;
  owner: PublicKey;
  baseMint: PublicKey;
  quote: QuoteSymbol;
  baseRaw: bigint;
  quoteRaw: bigint;
  feeBps: FeeTierBps;
  lockLiquidity: boolean;
  skipPartialSign?: boolean;
};

export type BuildPoolResult = {
  transaction: Transaction;
  positionNftKeypair: Keypair;
  pool: string;
  position: string;
  positionNft: string;
  initSqrtPrice: string;
  liquidityDelta: string;
  price: number;
  baseDecimals: number;
  quoteDecimals: number;
  baseAmount: string;
  quoteAmount: string;
  feeBps: FeeTierBps;
  lockLiquidity: boolean;
  estimatedRentLamports: number;
  unitsConsumed: number | null;
  blockhash: string;
  lastValidBlockHeight: number;
};

async function tokenProgramFor(conn: Connection, mint: PublicKey): Promise<PublicKey> {
  const info = await conn.getAccountInfo(mint, "confirmed");
  if (!info) throw new Error("Token mint not found on Solana");
  if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
  if (info.owner.equals(TOKEN_PROGRAM_ID)) return TOKEN_PROGRAM_ID;
  throw new Error("Unsupported token program");
}

/** Mint account + its token program (SPL Token or Token-2022). */
export async function readMint(conn: Connection, mint: PublicKey) {
  const program = await tokenProgramFor(conn, mint);
  return { program, mint: await getMint(conn, mint, "confirmed", program) };
}

async function rawAtaBalance(
  conn: Connection,
  owner: PublicKey,
  mint: PublicKey,
  programId: PublicKey,
): Promise<bigint> {
  const ata = getAssociatedTokenAddressSync(mint, owner, false, programId);
  const info = await conn.getAccountInfo(ata, "confirmed");
  if (!info) return BigInt(0);
  try {
    return BigInt(unpackAccount(ata, info, programId).amount.toString());
  } catch {
    return BigInt(0);
  }
}

function buildPoolFees(feeBps: FeeTierBps): PoolFeesParams {
  const baseFee = getBaseFeeParams({
    baseFeeMode: BaseFeeMode.FeeTimeSchedulerLinear,
    feeTimeSchedulerParam: {
      startingFeeBps: feeBps,
      endingFeeBps: feeBps,
      numberOfPeriod: 0,
      totalDuration: 0,
    },
  });
  return {
    baseFee,
    compoundingFeeBps: 0,
    padding: 0,
    dynamicFee: getDynamicFeeParams(feeBps),
  };
}

/**
 * Build a customizable DAMM v2 pool creation transaction.
 * Fee payer = owner (user's passkey wallet). No sponsor.
 */
export async function buildDammV2PoolTx(args: BuildPoolArgs): Promise<BuildPoolResult> {
  const { conn, owner, baseMint, quote, baseRaw, quoteRaw, feeBps, lockLiquidity } = args;
  const q = QUOTES[quote];
  const quoteMint = new PublicKey(q.mint);

  // Customizable pools are one-per-pair; fail early if one already exists.
  const predicted = deriveCustomizablePool(baseMint.toBase58(), quoteMint.toBase58());
  const existing = await conn.getAccountInfo(new PublicKey(predicted), "confirmed");
  if (existing) {
    throw new UserFacing(
      `A DAMM v2 pool for this pair already exists (${predicted.slice(0, 4)}…${predicted.slice(-4)}). Open it on Meteora instead.`,
    );
  }

  const [{ program: baseProgram, mint: baseMintInfo }, quoteProgram, solLamports] = await Promise.all([
    readMint(conn, baseMint),
    tokenProgramFor(conn, quoteMint),
    conn.getBalance(owner, "confirmed").then((n) => BigInt(n)),
  ]);

  // USDC is always classic SPL; base may be Token-2022.
  const [baseBalance, usdcBalance] = await Promise.all([
    rawAtaBalance(conn, owner, baseMint, baseProgram),
    quote === "USDC"
      ? rawAtaBalance(conn, owner, quoteMint, quoteProgram)
      : Promise.resolve(BigInt(0)),
  ]);

  const balErr = balanceError({
    quote,
    baseRaw,
    quoteRaw,
    baseBalance,
    solLamports,
    usdcBalance,
    symbol: "tokens",
  });
  if (balErr) throw new UserFacing(balErr);

  const assembled = await assembleDammV2PoolTx({
    conn,
    owner,
    baseMint,
    quote,
    baseRaw,
    quoteRaw,
    feeBps,
    lockLiquidity,
    baseProgram,
    quoteProgram,
    baseDecimals: baseMintInfo.decimals,
  });
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = assembled.transaction;
  tx.recentBlockhash = blockhash;

  // Backstop: simulate unsigned against mainnet before the user signs.
  const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), {
    sigVerify: false,
    replaceRecentBlockhash: false,
    commitment: "confirmed",
    accounts: { encoding: "base64", addresses: [owner.toBase58()] },
  });
  if (sim.value.err) {
    throw new UserFacing(simErrorMessage(sim.value.logs ?? [], sim.value.err));
  }
  const post = sim.value.accounts?.[0]?.lamports;
  const spent = typeof post === "number" ? solLamports - BigInt(post) : BigInt(0);
  const quoteSol = quote === "SOL" ? quoteRaw : BigInt(0);
  const rentAndFees = spent > quoteSol ? spent - quoteSol : BigInt(0);

  if (!args.skipPartialSign) {
    tx.partialSign(assembled.positionNftKeypair);
  }
  const withBudget = tx;
  const { pool, position, positionNft, initSqrtPrice, liquidityDelta, price } = assembled;

  return {
    transaction: withBudget,
    positionNftKeypair: assembled.positionNftKeypair,
    pool,
    position,
    positionNft,
    initSqrtPrice,
    liquidityDelta,
    price,
    baseDecimals: baseMintInfo.decimals,
    quoteDecimals: q.decimals,
    baseAmount: formatRaw(baseRaw, baseMintInfo.decimals),
    quoteAmount: formatRaw(quoteRaw, q.decimals),
    feeBps,
    lockLiquidity,
    estimatedRentLamports: Number(rentAndFees),
    unitsConsumed: sim.value.unitsConsumed ?? null,
    blockhash,
    lastValidBlockHeight,
  };
}

export class UserFacing extends Error {}

/** Map simulation logs to a message safe to show users (no RPC internals). */
export function simErrorMessage(logs: string[], err: unknown): string {
  const text = logs.join("\n");
  if (/insufficient (funds|lamports)/i.test(text)) return "Not enough balance to create this pool (tokens, SOL or USDC).";
  if (/already in use/i.test(text)) return "A DAMM v2 pool for this pair already exists.";
  if (/InvalidTokenBadge|TokenBadge|UnsupportNativeMint|unsupported/i.test(text)) {
    return "Meteora DAMM v2 does not support this token yet (Token-2022 extension needs a token badge).";
  }
  if (/PriceRange|InvalidPrice|sqrt/i.test(text)) return "That price is out of range. Adjust the token or quote amount.";
  if (/AmountIsZero|InvalidMinimumLiquidity|liquidity/i.test(text)) return "Amounts are too small to create a pool.";
  if (/exceeded CUs|compute units/i.test(text)) return "The pool transaction ran out of compute. Try again.";
  void err;
  return "Could not prepare this pool. Check the amounts and try again.";
}

export type AssembleArgs = BuildPoolArgs & {
  baseProgram: PublicKey;
  quoteProgram: PublicKey;
  baseDecimals: number;
  positionNftKeypair?: Keypair;
};

/**
 * Pure instruction assembly (no RPC reads): compute budget + SDK
 * initializeCustomizablePool (+ ATA creation, SOL wrap, optional permanent
 * lock) + unwrap leftover wSOL so the user gets the ATA rent back.
 * The returned tx has feePayer = owner and no blockhash/signatures yet.
 */
export async function assembleDammV2PoolTx(args: AssembleArgs) {
  const { conn, owner, baseMint, quote, baseRaw, quoteRaw, feeBps, lockLiquidity, baseProgram, quoteProgram, baseDecimals } = args;
  const q = QUOTES[quote];
  const quoteMint = new PublicKey(q.mint);
  const tokenAAmount = new BN(baseRaw.toString());
  const tokenBAmount = new BN(quoteRaw.toString());
  // Fees collected in the quote token (SOL/USDC), like Meteora launch pools.
  const collectFeeMode = CollectFeeMode.OnlyB;

  const cpAmm = new CpAmm(conn);
  const { initSqrtPrice, liquidityDelta } = cpAmm.preparePoolCreationParams({
    tokenAAmount,
    tokenBAmount,
    minSqrtPrice: MIN_SQRT_PRICE,
    maxSqrtPrice: MAX_SQRT_PRICE,
    collectFeeMode,
  });

  const positionNftKeypair = args.positionNftKeypair ?? Keypair.generate();
  const { tx, pool, position } = await cpAmm.createCustomPool({
    payer: owner,
    creator: owner,
    positionNft: positionNftKeypair.publicKey,
    tokenAMint: baseMint,
    tokenBMint: quoteMint,
    tokenAAmount,
    tokenBAmount,
    sqrtMinPrice: MIN_SQRT_PRICE,
    sqrtMaxPrice: MAX_SQRT_PRICE,
    initSqrtPrice,
    liquidityDelta,
    poolFees: buildPoolFees(feeBps),
    hasAlphaVault: false,
    collectFeeMode,
    activationPoint: null,
    activationType: ActivationType.Timestamp,
    tokenAProgram: baseProgram,
    tokenBProgram: quoteProgram,
    isLockLiquidity: lockLiquidity,
  });

  const transaction = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: POOL_CU_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: POOL_CU_PRICE_MICROLAMPORTS }),
    ...tx.instructions,
  );
  if (quote === "SOL") {
    const wsolAta = getAssociatedTokenAddressSync(quoteMint, owner, true, TOKEN_PROGRAM_ID);
    transaction.add(createCloseAccountInstruction(wsolAta, owner, owner, [], TOKEN_PROGRAM_ID));
  }
  transaction.feePayer = owner;

  return {
    transaction,
    positionNftKeypair,
    pool: pool.toBase58(),
    position: position.toBase58(),
    positionNft: positionNftKeypair.publicKey.toBase58(),
    initSqrtPrice: initSqrtPrice.toString(),
    liquidityDelta: liquidityDelta.toString(),
    price: Number(getPriceFromSqrtPrice(initSqrtPrice, baseDecimals, q.decimals).toString()),
  };
}

/** Read balances for the info API / UI. */
export async function fetchPoolInfo(conn: Connection, owner: string | null, mint: string) {
  const baseMint = new PublicKey(mint);
  const { program: baseProgram, mint: baseMintInfo } = await readMint(conn, baseMint);
  const supply = formatRaw(BigInt(baseMintInfo.supply.toString()), baseMintInfo.decimals);
  let baseBalance = "0";
  let solLamports = "0";
  let usdcBalance = "0";
  const pools: { quote: QuoteSymbol; pool: string; exists: boolean }[] = [];

  for (const q of ["SOL", "USDC"] as QuoteSymbol[]) {
    const pool = deriveCustomizablePool(mint, QUOTES[q].mint);
    const info = await conn.getAccountInfo(new PublicKey(pool), "confirmed");
    pools.push({ quote: q, pool, exists: !!info });
  }

  if (owner) {
    const ownerPk = new PublicKey(owner);
    const [bal, sol, usdc] = await Promise.all([
      rawAtaBalance(conn, ownerPk, baseMint, baseProgram),
      conn.getBalance(ownerPk, "confirmed").then((n) => BigInt(n)),
      rawAtaBalance(conn, ownerPk, new PublicKey(USDC_MINT), TOKEN_PROGRAM_ID),
    ]);
    baseBalance = formatRaw(bal, baseMintInfo.decimals);
    solLamports = sol.toString();
    usdcBalance = formatRaw(usdc, 6);
  }

  return {
    mint,
    decimals: baseMintInfo.decimals,
    supply,
    baseBalance,
    solLamports,
    usdcBalance,
    pools,
    wsol: WSOL_MINT,
    usdc: USDC_MINT,
  };
}
