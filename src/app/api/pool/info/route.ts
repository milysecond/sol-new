/**
 * GET /api/pool/info?mint=<mint>&owner=<wallet>
 * Base-token facts for the /pool creator: decimals, supply, the user's
 * balances (token, SOL, USDC), existing DAMM v2 customizable pools for
 * <mint>/SOL and <mint>/USDC, token name/symbol/icon and the SOL USD price.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection } from "@solana/web3.js";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { getAssetBatch } from "@/lib/helius-das";
import { fetchPoolInfo } from "@/lib/pool/build";
import { WSOL_MINT, isMintAddress, meteoraPoolUrl } from "@/lib/pool/damm";

export const dynamic = "force-dynamic";

async function solUsd(): Promise<number | null> {
  try {
    const res = await fetch(`https://lite-api.jup.ag/price/v3?ids=${WSOL_MINT}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, { usdPrice?: number } | undefined>;
    const p = j?.[WSOL_MINT]?.usdPrice;
    return typeof p === "number" && p > 0 ? p : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint")?.trim() || "";
  const ownerRaw = req.nextUrl.searchParams.get("owner")?.trim() || "";
  if (!isMintAddress(mint)) {
    return NextResponse.json({ ok: false, error: "Enter a valid token mint address" }, { status: 400 });
  }
  const owner = isMintAddress(ownerRaw) ? ownerRaw : null;
  const conn = new Connection(mainnetRpcUrl(), "confirmed");
  try {
    const [info, assets, sol] = await Promise.all([
      fetchPoolInfo(conn, owner, mint),
      getAssetBatch([mint]).catch(() => []),
      solUsd(),
    ]);
    const a = assets[0];
    return NextResponse.json(
      {
        ok: true,
        ...info,
        pools: info.pools.map((p) => ({ ...p, meteoraUrl: meteoraPoolUrl(p.pool) })),
        name: a?.content?.metadata?.name || null,
        symbol: a?.content?.metadata?.symbol || a?.token_info?.symbol || null,
        icon: a?.content?.links?.image || a?.content?.files?.[0]?.cdn_uri || null,
        solUsd: sol,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    const known = /not found|Unsupported token program|could not find mint|TokenAccountNotFound|TokenInvalidAccountOwner/i.test(msg);
    return NextResponse.json(
      { ok: false, error: known ? "That address is not an SPL token mint" : "Network busy — try again in a moment" },
      { status: known ? 404 : 503 },
    );
  }
}
