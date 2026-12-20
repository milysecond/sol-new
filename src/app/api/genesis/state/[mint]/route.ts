import { NextResponse } from "next/server";
import { rpcUrlFor } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { FAIR_BUCKET_INDEX, FAIR_DECIMALS, fairQuoteInfoForMint } from "@/lib/fair-launch";
import {
  computeMeteoraGraduationBlockedReason,
  computeRaydiumGraduationBlockedReason,
  type FairGraduationDex,
} from "@/lib/fair-settlement-tx";
import { deriveCustomizablePool } from "@/lib/pool/damm";

export const runtime = "nodejs";

const DEFAULT_PUBKEY = "11111111111111111111111111111111";

function getTime(condition: { __kind: string; time?: bigint }): number {
  if (condition.__kind === "TimeAbsolute" && condition.time !== undefined) {
    return Number(condition.time);
  }
  return 0;
}

async function fetchOffchainMeta(uri: string): Promise<{ description: string | null; imageUrl: string | null }> {
  const clean = uri.replace(/\0/g, "").trim();
  if (!clean || (!clean.startsWith("https://") && !clean.startsWith("http://"))) {
    return { description: null, imageUrl: null };
  }
  try {
    const res = await fetch(clean, {
      signal: AbortSignal.timeout(3_000),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { description: null, imageUrl: null };
    const json = (await res.json()) as { description?: unknown; image?: unknown };
    return {
      description: typeof json.description === "string" && json.description.trim() ? json.description.trim() : null,
      imageUrl: typeof json.image === "string" && json.image.trim() ? json.image.trim() : null,
    };
  } catch {
    return { description: null, imageUrl: null };
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  const url = new URL(req.url);
  const networkParam = url.searchParams.get("network");
  const network: "mainnet" | "devnet" = networkParam === "devnet" ? "devnet" : "mainnet";
  const walletParam = url.searchParams.get("wallet")?.trim() || null;

  try {
    const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
    const {
      genesis,
      fetchGenesisAccountV2,
      findGenesisAccountV2Pda,
      findLaunchPoolBucketV2Pda,
      findLaunchPoolDepositV2Pda,
      findRaydiumCpmmBucketV2Pda,
      findUnlockedBucketV2Pda,
      safeFetchLaunchPoolBucketV2,
      safeFetchLaunchPoolDepositV2,
      safeFetchRaydiumCpmmBucketV2,
      safeFetchUnlockedBucketV2,
    } = await import("@metaplex-foundation/genesis");
    const { mplTokenMetadata, safeFetchMetadataFromSeeds } = await import(
      "@metaplex-foundation/mpl-token-metadata"
    );
    const { isSome, publicKey } = await import("@metaplex-foundation/umi");

    const rpcUrl = rpcUrlFor(network);
    const umi = createUmi(rpcUrl).use(genesis()).use(mplTokenMetadata());
    const mintPk = publicKey(mint);
    const [genesisAccountPda] = findGenesisAccountV2Pda(umi, { baseMint: mintPk, genesisIndex: 0 });

    let account;
    try {
      account = await fetchGenesisAccountV2(umi, genesisAccountPda);
    } catch {
      return NextResponse.json({ error: "Fair launch not found" }, { status: 404 });
    }

    const [unlockedFeePda] = findUnlockedBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_FEE,
    });
    const [meteoraLpBucketPda] = findUnlockedBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.METEORA_LP,
    });
    const [raydiumBucketPda] = findRaydiumCpmmBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.RAYDIUM_LP,
    });
    const [fairPoolBucketPda] = findLaunchPoolBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.LAUNCH_POOL,
    });
    const [unlockedCreatorPda] = findUnlockedBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: FAIR_BUCKET_INDEX.UNLOCKED_CREATOR,
    });
    const [legacyPoolBucketPda] = findLaunchPoolBucketV2Pda(umi, {
      genesisAccount: genesisAccountPda,
      bucketIndex: 1,
    });

    const [unlockedFeeBucket, meteoraLpBucket, raydiumBucket, fairPoolBucket, creatorBucket, legacyPoolBucket, onchainMeta] =
      await Promise.all([
        safeFetchUnlockedBucketV2(umi, unlockedFeePda).catch(() => null),
        safeFetchUnlockedBucketV2(umi, meteoraLpBucketPda).catch(() => null),
        safeFetchRaydiumCpmmBucketV2(umi, raydiumBucketPda).catch(() => null),
        safeFetchLaunchPoolBucketV2(umi, fairPoolBucketPda).catch(() => null),
        safeFetchUnlockedBucketV2(umi, unlockedCreatorPda).catch(() => null),
        safeFetchLaunchPoolBucketV2(umi, legacyPoolBucketPda).catch(() => null),
        safeFetchMetadataFromSeeds(umi, { mint: mintPk }).catch(() => null),
      ]);

    const isFairLaunch = Boolean(fairPoolBucket || meteoraLpBucket || raydiumBucket);
    const graduationDex: FairGraduationDex | null = meteoraLpBucket
      ? "meteora"
      : raydiumBucket
        ? "raydium"
        : null;
    // Quote currency comes from the on-chain genesis account (WSOL for SOL pools, USDC otherwise).
    const quote = fairQuoteInfoForMint(account.quoteMint.toString());
    const quoteFields = {
      quoteMint: account.quoteMint.toString(),
      quoteSymbol: quote.symbol,
      quoteDecimals: quote.decimals,
    };
    const launchPoolBucket = fairPoolBucket ?? legacyPoolBucket;
    const launchPoolBucketPda = fairPoolBucket ? fairPoolBucketPda : legacyPoolBucketPda;

    let token: {
      name: string | null;
      symbol: string | null;
      description: string | null;
      imageUrl: string | null;
    } | undefined;

    if (onchainMeta) {
      const cleanName = onchainMeta.name.replace(/\0/g, "").trim() || null;
      const cleanSymbol = onchainMeta.symbol.replace(/\0/g, "").trim() || null;
      const offchain = await fetchOffchainMeta(onchainMeta.uri);
      token = {
        name: cleanName,
        symbol: cleanSymbol,
        description: offchain.description,
        imageUrl: offchain.imageUrl,
      };
    }

    let userDepositLamports: string | null = null;
    let userClaimed = false;
    if (walletParam && launchPoolBucket) {
      try {
        const walletPk = publicKey(walletParam);
        const [depositPda] = findLaunchPoolDepositV2Pda(umi, {
          bucket: launchPoolBucketPda,
          recipient: walletPk,
        });
        const deposit = await safeFetchLaunchPoolDepositV2(umi, depositPda).catch(() => null);
        if (deposit) {
          userDepositLamports = deposit.amountQuoteToken.toString();
          userClaimed = Boolean(deposit.claimed);
        }
      } catch {
        // Ignore invalid wallet query parameter
      }
    }

    const raydiumPoolState =
      raydiumBucket && raydiumBucket.poolState.toString() !== DEFAULT_PUBKEY
        ? raydiumBucket.poolState.toString()
        : null;
    const raydiumGraduated = raydiumBucket
      ? raydiumPoolState !== null || raydiumBucket.graduatedBaseTokenAmount > BigInt(0)
      : false;
    const raydiumHasCreatorFee = raydiumBucket ? isSome(raydiumBucket.extensions.creatorFee) : false;
    const raydiumQuoteInSigner = raydiumBucket ? raydiumBucket.quoteTokenInSigner.toString() : null;

    let meteoraPool: string | null = null;
    let meteoraGraduated = false;
    if (meteoraLpBucket) {
      const predictedPool = deriveCustomizablePool(mint, account.quoteMint.toString());
      const poolAcc = await umi.rpc.getAccount(publicKey(predictedPool)).catch(() => null);
      if (poolAcc?.exists) {
        meteoraPool = predictedPool;
        meteoraGraduated = true;
      }
    }
    const meteoraBucketClaimed = meteoraLpBucket ? Boolean(meteoraLpBucket.claimed) : false;
    const graduated = graduationDex === "meteora" ? meteoraGraduated : raydiumGraduated;

    const creatorRecipient = creatorBucket ? creatorBucket.recipient.toString() : null;
    const creatorTokenAllocation = creatorBucket
      ? creatorBucket.bucket.baseTokenAllocation.toString()
      : null;
    const creatorClaimed = creatorBucket ? Boolean(creatorBucket.claimed) : false;
    const creatorClaimStartTs = creatorBucket ? getTime(creatorBucket.claimStartCondition) : undefined;
    const creatorClaimEndTs = creatorBucket ? getTime(creatorBucket.claimEndCondition) : undefined;

    const nowSecs = Math.floor(Date.now() / 1000);
    let phase = "unknown";

    if (launchPoolBucket) {
      const depositStart = getTime(launchPoolBucket.depositStartCondition);
      const depositEnd = getTime(launchPoolBucket.depositEndCondition);
      const claimStart = getTime(launchPoolBucket.claimStartCondition);
      const claimEnd = getTime(launchPoolBucket.claimEndCondition);

      if (nowSecs < depositStart) phase = "upcoming";
      else if (nowSecs < depositEnd) phase = "depositing";
      else if (nowSecs < claimStart) phase = "transitioning";
      else if (nowSecs < claimEnd) phase = "claiming";
      else phase = "ended";

      const minDep = launchPoolBucket.extensions.minimumDepositAmount;
      const maxDep = launchPoolBucket.extensions.depositLimit;
      const endBehaviors = launchPoolBucket.endBehaviors ?? [];
      const settlementTriggered =
        endBehaviors.length > 0 && endBehaviors.every((b) => Boolean(b.processed));
      const raydiumGraduationBlockedReason = raydiumBucket
        ? computeRaydiumGraduationBlockedReason({
            settlementTriggered,
            raydiumGraduated,
            lpBaseAllocationRaw: raydiumBucket.bucket.baseTokenAllocation,
            quoteInSignerRaw: raydiumBucket.quoteTokenInSigner,
            priceNumeratorRaw: raydiumBucket.priceNumerator,
            priceDenominatorRaw: raydiumBucket.priceDenominator,
            baseDecimals: FAIR_DECIMALS,
          })
        : null;
      const meteoraGraduationBlockedReason = meteoraLpBucket
        ? computeMeteoraGraduationBlockedReason({
            meteoraGraduated,
            lpBaseAllocationRaw: meteoraLpBucket.bucket.baseTokenAllocation,
            raisedQuoteRaw: launchPoolBucket.quoteTokenDepositTotal,
            lpBucketClaimed: meteoraBucketClaimed,
          })
        : null;

      return NextResponse.json({
        ok: true,
        network,
        isFairLaunch,
        ...quoteFields,
        token,
        genesisAccount: genesisAccountPda.toString(),
        launchAccount: genesisAccountPda.toString(),
        launchPoolBucket: launchPoolBucketPda.toString(),
        unlockedBucket: unlockedFeeBucket ? unlockedFeePda.toString() : undefined,
        creatorBucket: creatorBucket ? unlockedCreatorPda.toString() : undefined,
        creatorRecipient,
        creatorTokenAllocation,
        creatorClaimed,
        creatorClaimStartTs,
        creatorClaimEndTs,
        graduationDex,
        graduated,
        meteoraLpBucket: meteoraLpBucket ? meteoraLpBucketPda.toString() : undefined,
        meteoraTokenAllocation: meteoraLpBucket
          ? meteoraLpBucket.bucket.baseTokenAllocation.toString()
          : undefined,
        meteoraGraduated,
        meteoraPool,
        meteoraBucketClaimed,
        meteoraGraduationBlockedReason,
        raydiumBucket: raydiumBucket ? raydiumBucketPda.toString() : undefined,
        raydiumTokenAllocation: raydiumBucket
          ? raydiumBucket.bucket.baseTokenAllocation.toString()
          : undefined,
        raydiumGraduated,
        raydiumPoolState,
        raydiumQuoteInSigner,
        raydiumHasCreatorFee,
        settlementTriggered,
        raydiumGraduationBlockedReason,
        phase,
        finalized: account.finalized,
        totalSupply: account.totalSupplyBaseToken.toString(),
        quoteTokenDepositTotal: launchPoolBucket.quoteTokenDepositTotal.toString(),
        depositCount: Number(launchPoolBucket.depositCount),
        tokenAllocation: launchPoolBucket.bucket.baseTokenAllocation.toString(),
        minimumDepositLamports: isSome(minDep) ? minDep.value.amount.toString() : null,
        depositLimitLamports: isSome(maxDep) ? maxDep.value.limit.toString() : null,
        depositStartTs: depositStart,
        depositEndTs: depositEnd,
        claimStartTs: claimStart,
        claimEndTs: claimEnd,
        userDepositLamports,
        userClaimed,
      });
    }

    return NextResponse.json({
      ok: true,
      network,
      isFairLaunch,
      ...quoteFields,
      token,
      genesisAccount: genesisAccountPda.toString(),
      launchAccount: genesisAccountPda.toString(),
      unlockedBucket: unlockedFeeBucket ? unlockedFeePda.toString() : undefined,
      creatorBucket: creatorBucket ? unlockedCreatorPda.toString() : undefined,
      creatorRecipient,
      creatorTokenAllocation,
      creatorClaimed,
      creatorClaimStartTs,
      creatorClaimEndTs,
      graduationDex,
      graduated,
      meteoraLpBucket: meteoraLpBucket ? meteoraLpBucketPda.toString() : undefined,
      meteoraGraduated,
      meteoraPool,
      raydiumBucket: raydiumBucket ? raydiumBucketPda.toString() : undefined,
      raydiumGraduated,
      phase,
      finalized: account.finalized,
      totalSupply: account.totalSupplyBaseToken.toString(),
    });
  } catch (e) {
    console.error("fair/state error", redactRpcError(e));
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
