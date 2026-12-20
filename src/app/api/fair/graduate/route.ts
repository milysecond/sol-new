import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, unpackAccount } from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import {
  FAIR_BUCKET_INDEX,
  FAIR_DECIMALS,
  fairQuoteInfoForMint,
} from "@/lib/fair-launch";
import {
  METEORA_GRADUATION_MIN_DEV_LAMPORTS,
  prepareFairMeteoraGraduationV1,
  prepareFairMeteoraTriggerV1,
} from "@/lib/fair-meteora-graduate";
import { sendAndConfirmV1Transaction } from "@/lib/solana-v1-tx";
import { deriveCustomizablePool, formatRaw, meteoraPoolUrl } from "@/lib/pool/damm";

export const runtime = "nodejs";
export const maxDuration = 60;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

function getTime(condition: { __kind: string; time?: bigint }): number {
  if (condition.__kind === "TimeAbsolute" && condition.time !== undefined) {
    return Number(condition.time);
  }
  return 0;
}

async function readTokenBalance(conn: Connection, ata: PublicKey): Promise<bigint> {
  const info = await conn.getAccountInfo(ata, "confirmed");
  if (!info) return BigInt(0);
  try {
    return BigInt(unpackAccount(ata, info, TOKEN_PROGRAM_ID).amount.toString());
  } catch {
    return BigInt(0);
  }
}

export async function POST(req: NextRequest) {
  let body: { mint?: unknown; network?: unknown };
  try {
    body = (await req.json()) as { mint?: unknown; network?: unknown };
  } catch {
    return fail("Invalid JSON body.", 400);
  }

  const mintRaw = typeof body.mint === "string" ? body.mint.trim() : "";
  if (!mintRaw) return fail("mint is required.", 400);
  let mintPk: PublicKey;
  try {
    mintPk = new PublicKey(mintRaw);
  } catch {
    return fail("Invalid mint address.", 400);
  }
  const mint = mintPk.toBase58();
  const network: "mainnet" | "devnet" = body.network === "devnet" ? "devnet" : "mainnet";

  if (!devWalletConfigured()) {
    return fail("Settlement wallet is not configured on this server.", 503);
  }

  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `fair:graduate:ip:${ip}`, limit: 10, windowSec: 3_600 },
      { key: `fair:graduate:mint:${mint}`, limit: 5, windowSec: 3_600 },
    ]);
    if (over) {
      return fail("Too many graduation attempts. Please wait a few minutes and try again.", 429);
    }
  } catch {
    return fail("Rate limiter unavailable. Try again shortly.", 503);
  }

  let devWallet: Keypair;
  try {
    devWallet = loadDevWallet();
  } catch (e) {
    return fail(redactRpcError(e, "Settlement wallet unavailable."), 503);
  }

  const rpcUrl = rpcUrlFor(network);
  const conn = new Connection(rpcUrl, "confirmed");

  try {
    const { createUmiWithKeypair } = await import("@/lib/umi-passkey");
    const {
      genesis,
      fetchGenesisAccountV2,
      findGenesisAccountV2Pda,
      findLaunchPoolBucketV2Pda,
      findUnlockedBucketV2Pda,
      safeFetchLaunchPoolBucketV2,
      safeFetchUnlockedBucketV2,
    } = await import("@metaplex-foundation/genesis");
    const { publicKey } = await import("@metaplex-foundation/umi");

    const umi = (await createUmiWithKeypair(rpcUrl, devWallet)).use(genesis());
    const mintUmi = publicKey(mint);
    const [genesisAccountPda] = findGenesisAccountV2Pda(umi, { baseMint: mintUmi, genesisIndex: 0 });

    let genesisAccount;
    try {
      genesisAccount = await fetchGenesisAccountV2(umi, genesisAccountPda);
    } catch {
      return fail("Fair launch not found on-chain.", 404);
    }
    if (!genesisAccount.finalized) {
      return fail("Fair launch is not finalized.", 400);
    }

    const quoteMintStr = genesisAccount.quoteMint.toString();
    const quote = fairQuoteInfoForMint(quoteMintStr);

    // Idempotency check FIRST: if the Meteora DAMM v2 pool already exists, return it immediately.
    const predictedPool = deriveCustomizablePool(mint, quoteMintStr);
    const existingPoolInfo = await conn.getAccountInfo(new PublicKey(predictedPool), "confirmed");
    if (existingPoolInfo) {
      return NextResponse.json({
        ok: true,
        alreadyGraduated: true,
        pool: predictedPool,
        meteoraUrl: meteoraPoolUrl(predictedPool),
      });
    }

    const [feeBucketPda] = findUnlockedBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_FEE,
    });
    const [meteoraLpBucketPda] = findUnlockedBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.METEORA_LP,
    });
    const [launchPoolBucketPda] = findLaunchPoolBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.LAUNCH_POOL,
    });

    const [feeBucket, meteoraLpBucket, launchPoolBucket] = await Promise.all([
      safeFetchUnlockedBucketV2(umi, feeBucketPda).catch(() => null),
      safeFetchUnlockedBucketV2(umi, meteoraLpBucketPda).catch(() => null),
      safeFetchLaunchPoolBucketV2(umi, launchPoolBucketPda).catch(() => null),
    ]);

    if (!launchPoolBucket) {
      return fail("Launch pool bucket not found.", 404);
    }
    if (!meteoraLpBucket) {
      return fail(
        "This Fair launch does not use a Meteora LP bucket (legacy Raydium pools graduate on-chain via Raydium).",
        400,
      );
    }
    if (!feeBucket) {
      return fail("Fee bucket not found.", 404);
    }

    // Strict ownership verification: only graduate genuine sol.new Fair launches assigned to our settlement wallet.
    const expectedRecipient = devWallet.publicKey.toBase58();
    if (meteoraLpBucket.recipient.toString() !== expectedRecipient) {
      return fail("This pool's LP bucket is not managed by sol.new's settlement wallet.", 403);
    }

    const nowSecs = Math.floor(Date.now() / 1000);
    const claimEndTs = getTime(launchPoolBucket.claimEndCondition);
    if (claimEndTs > 0 && nowSecs < claimEndTs) {
      return fail("Graduation opens after the claim window ends.", 400);
    }

    const baseRaw = BigInt(meteoraLpBucket.bucket.baseTokenAllocation.toString());
    if (baseRaw <= BigInt(0)) {
      return fail("Meteora LP bucket holds 0 base tokens.", 400);
    }

    const raisedQuoteRaw = BigInt(launchPoolBucket.quoteTokenDepositTotal.toString());
    if (raisedQuoteRaw <= BigInt(0)) {
      return fail("No quote funds were raised during the deposit window — cannot create a Meteora pool.", 400);
    }

    if (meteoraLpBucket.claimed) {
      return fail("The Meteora LP bucket was already claimed, but no Meteora pool exists on-chain.", 409);
    }

    // Verify settlement wallet has enough SOL for DAMM v2 pool creation rent (~0.02 SOL + buffer).
    const devBal = await conn.getBalance(devWallet.publicKey, "confirmed");
    if (devBal < METEORA_GRADUATION_MIN_DEV_LAMPORTS) {
      return fail("Settlement wallet SOL balance is low. Please try again shortly.", 503);
    }

    // Step 1 (if not already run): triggerBehaviorsV2 via Solana v1 tx to route 95% quote to meteoraLpBucket.
    const endBehaviors = launchPoolBucket.endBehaviors ?? [];
    const settlementTriggered =
      endBehaviors.length > 0 && endBehaviors.every((b) => Boolean(b.processed));
    let triggerSignature: string | null = null;
    if (!settlementTriggered) {
      const triggerPrepared = await prepareFairMeteoraTriggerV1({
        umi,
        genesisAccount: genesisAccountPda.toString(),
        launchPoolBucket: launchPoolBucketPda.toString(),
        meteoraLpBucket: meteoraLpBucketPda.toString(),
        feeBucket: feeBucketPda.toString(),
        baseMint: mint,
        quoteMint: quoteMintStr,
        settlementWallet: devWallet,
      });
      triggerSignature = await sendAndConfirmV1Transaction(
        rpcUrl,
        (recentBlockhash) => triggerPrepared.buildTx(recentBlockhash),
        { label: "Trigger Fair settlement" },
      );
    }

    // Read the exact quote balance now sitting in meteoraLpBucket's quote ATA.
    const meteoraLpQuoteAta = getAssociatedTokenAddressSync(
      new PublicKey(quoteMintStr),
      new PublicKey(meteoraLpBucketPda.toString()),
      true,
      TOKEN_PROGRAM_ID,
    );
    const quoteRaw = await readTokenBalance(conn, meteoraLpQuoteAta);
    if (quoteRaw <= BigInt(0)) {
      return fail("No raised quote funds were found in the Meteora LP bucket after settlement.", 400);
    }

    // Step 2: Atomic Solana v1 tx — claimUnlockedV2 + CpAmm.createCustomPool (permanent LP lock) [+ close WSOL ATA].
    const gradPrepared = await prepareFairMeteoraGraduationV1({
      umi,
      conn,
      genesisAccount: genesisAccountPda.toString(),
      meteoraLpBucket: meteoraLpBucketPda.toString(),
      baseMint: mint,
      quoteMint: quoteMintStr,
      baseRaw,
      quoteRaw,
      baseDecimals: FAIR_DECIMALS,
      quoteDecimals: quote.decimals,
      settlementWallet: devWallet,
    });
    const signature = await sendAndConfirmV1Transaction(
      rpcUrl,
      (recentBlockhash) => gradPrepared.buildTx(recentBlockhash),
      { label: "Graduate Fair pool to Meteora DAMM v2" },
    );

    const poolAddr = gradPrepared.pool;
    return NextResponse.json({
      ok: true,
      alreadyGraduated: false,
      pool: poolAddr,
      position: gradPrepared.position,
      positionNft: gradPrepared.positionNft,
      signature,
      triggerSignature,
      meteoraUrl: meteoraPoolUrl(poolAddr),
      baseAmount: formatRaw(baseRaw, FAIR_DECIMALS),
      quoteAmount: formatRaw(quoteRaw, quote.decimals),
      quoteSymbol: quote.symbol,
    });
  } catch (e) {
    console.error("fair/graduate error", redactRpcError(e));
    return fail(redactRpcError(e, "Failed to graduate Fair pool to Meteora."), 500);
  }
}
