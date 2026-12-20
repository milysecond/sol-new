import { NextRequest, NextResponse } from "next/server";
import { rpcUrlFor } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { listFairLaunches, type FairLaunchRecord } from "@/lib/fair-launches-db";
import { fairQuoteInfoForMint } from "@/lib/fair-launch";

export const runtime = "nodejs";

const DEFAULT_PUBKEY = "11111111111111111111111111111111";

export type FairLaunchStatus = "upcoming" | "live" | "ended" | "graduated" | "unknown";

export type FairLaunchListItem = FairLaunchRecord & {
  status: FairLaunchStatus;
  solRaised: number | null;
  raisedLamports: string | null;
  depositCount: number | null;
  graduated: boolean;
  /** Amount raised in the pool's quote currency (SOL or USDC). */
  quoteRaised: number | null;
  quoteDecimals: number;
  /** Launch pool token allocation, raw base units (9 dp). */
  poolAllocationRaw?: string | null;
  claimStartTs?: number | null;
  claimEndTs?: number | null;
};

/**
 * GET /api/fair/launches?network=mainnet|devnet
 * Lists recorded Fair launches (newest first) enriched with live on-chain
 * launch-pool state (SOL raised, status, exact start/end) via batched
 * getMultipleAccountsInfo calls.
 */
export async function GET(req: NextRequest) {
  const networkParam = req.nextUrl.searchParams.get("network");
  const network: "mainnet" | "devnet" = networkParam === "devnet" ? "devnet" : "mainnet";
  const limitRaw = parseInt(req.nextUrl.searchParams.get("limit") || "50", 10) || 50;
  const limit = Math.min(Math.max(1, limitRaw), 100);

  try {
    const rows = await listFairLaunches(network, limit);
    const nowSecs = Math.floor(Date.now() / 1000);

    let launches: FairLaunchListItem[] = rows.map((r) => ({
      ...r,
      status: fallbackStatus(r, nowSecs),
      solRaised: null,
      raisedLamports: null,
      depositCount: null,
      graduated: false,
      quoteRaised: null,
      quoteDecimals: fairQuoteInfoForMint(r.quoteMint).decimals,
    }));

    if (rows.length > 0) {
      try {
        launches = await enrich(launches, network, nowSecs);
      } catch (e) {
        console.error("fair/launches enrich error", redactRpcError(e));
      }
    }

    return NextResponse.json(
      { ok: true, network, count: launches.length, now: nowSecs, launches },
      { headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" } },
    );
  } catch (e) {
    return NextResponse.json({ ok: false, error: redactRpcError(e) }, { status: 500 });
  }
}

function fallbackStatus(r: FairLaunchRecord, now: number): FairLaunchStatus {
  if (r.endTime && now >= r.endTime) return "ended";
  if (r.startTime && now < r.startTime) return "upcoming";
  if (r.endTime) return "live";
  return "unknown";
}

async function enrich(
  items: FairLaunchListItem[],
  network: "mainnet" | "devnet",
  now: number,
): Promise<FairLaunchListItem[]> {
  const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
  const { genesis, deserializeLaunchPoolBucketV2, deserializeRaydiumCpmmBucketV2,
      deserializeGenesisAccountV2,
    } = await import(
    "@metaplex-foundation/genesis"
  );
  const { publicKey } = await import("@metaplex-foundation/umi");

  const umi = createUmi(rpcUrlFor(network)).use(genesis());

  const poolKeys = items.map((i) => publicKey(i.launchPoolBucket));
  const rayIdx: number[] = [];
  items.forEach((i, idx) => {
    if (i.raydiumBucket) rayIdx.push(idx);
  });
  const rayKeys = rayIdx.map((idx) => publicKey(items[idx].raydiumBucket as string));

  // rpc.getAccounts preserves index alignment (safeFetchAll drops missing accounts).
  const genesisKeys = items.map((i) => publicKey(i.launchAccount));
  const [poolAccounts, rayAccounts, genesisAccounts] = await Promise.all([
    umi.rpc.getAccounts(poolKeys),
    rayKeys.length ? umi.rpc.getAccounts(rayKeys) : Promise.resolve([]),
    umi.rpc.getAccounts(genesisKeys),
  ]);

  const graduatedByIdx = new Map<number, boolean>();
  rayIdx.forEach((itemIdx, k) => {
    const acc = rayAccounts[k];
    if (!acc || !acc.exists) return;
    try {
      const rb = deserializeRaydiumCpmmBucketV2(acc);
      graduatedByIdx.set(
        itemIdx,
        rb.poolState.toString() !== DEFAULT_PUBKEY || rb.graduatedBaseTokenAmount > BigInt(0),
      );
    } catch {
      /* not a raydium bucket */
    }
  });

  // On-chain quote mint per launch (authoritative; falls back to the stored value).
  const quoteMintByIdx = genesisAccounts.map((acc) => {
    if (!acc || !acc.exists) return null;
    try {
      return deserializeGenesisAccountV2(acc).quoteMint.toString();
    } catch {
      return null;
    }
  });

  const pools = poolAccounts.map((acc) => {
    if (!acc || !acc.exists) return null;
    try {
      return deserializeLaunchPoolBucketV2(acc);
    } catch {
      return null;
    }
  });

  return items.map((stored, idx) => {
    const onchainQuote = quoteMintByIdx[idx];
    const quote = fairQuoteInfoForMint(onchainQuote ?? stored.quoteMint);
    const item: FairLaunchListItem = {
      ...stored,
      quoteMint: onchainQuote ?? stored.quoteMint,
      quoteSymbol: quote.symbol,
      quoteDecimals: quote.decimals,
    };
    const pool = pools[idx];
    const graduated = graduatedByIdx.get(idx) ?? false;
    if (!pool) {
      return { ...item, graduated, status: graduated ? "graduated" : item.status };
    }
    const start = timeOf(pool.depositStartCondition) || item.startTime;
    const end = timeOf(pool.depositEndCondition) || item.endTime;
    const raised = pool.quoteTokenDepositTotal;
    let status: FairLaunchStatus;
    if (start && now < start) status = "upcoming";
    else if (end && now < end) status = "live";
    else status = graduated ? "graduated" : "ended";
    return {
      ...item,
      startTime: start ?? null,
      endTime: end ?? null,
      raisedLamports: raised.toString(),
      solRaised: Number(raised) / 10 ** quote.decimals,
      quoteRaised: Number(raised) / 10 ** quote.decimals,
      depositCount: Number(pool.depositCount),
      poolAllocationRaw: pool.bucket.baseTokenAllocation.toString(),
      claimStartTs: timeOf(pool.claimStartCondition) || null,
      claimEndTs: timeOf(pool.claimEndCondition) || null,
      graduated,
      status,
    };
  });
}

function timeOf(condition: { __kind: string; time?: bigint }): number {
  if (condition.__kind === "TimeAbsolute" && condition.time !== undefined) return Number(condition.time);
  return 0;
}

