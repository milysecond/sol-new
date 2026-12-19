/**
 * POST /api/pool/build — Meteora DAMM v2 (cp-amm) customizable pool creation.
 *
 * Body: { owner, baseMint, quote: "SOL"|"USDC", baseAmount, quoteAmount, feeBps, lockLiquidity }
 *
 * The user's own wallet is fee payer and pays all pool rent + liquidity (no
 * sponsor). The server validates input + balances, builds the tx with the
 * official SDK, simulates it on mainnet, partial-signs only with the fresh
 * position-NFT mint keypair and returns it for the user to sign.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { UserFacing, buildDammV2PoolTx, readMint } from "@/lib/pool/build";
import { isMintAddress, jupiterBuyUrl, meteoraPoolUrl, validatePoolInput } from "@/lib/pool/damm";
import { redactRpcError } from "@/lib/redact-error";
import { sealCosignToken } from "@/lib/cosign-token";

export const dynamic = "force-dynamic";

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("Invalid JSON");
  }
  if (!body || typeof body !== "object") return fail("Invalid JSON");
  if (!isMintAddress(body.owner)) return fail("Connect a wallet first");
  if (!isMintAddress(body.baseMint)) return fail("Enter a valid token mint address");
  const owner = new PublicKey(body.owner);
  if (!PublicKey.isOnCurve(owner.toBytes())) return fail("Connect a wallet first");

  // User pays, so this only guards RPC load; fail open if the DB is down.
  try {
    const ip = clientIpFrom(req.headers);
    const over = await hitRateLimits([
      { key: `pool-build:ip:${ip}`, limit: 30, windowSec: 600 },
      { key: `pool-build:wallet:${owner.toBase58()}`, limit: 20, windowSec: 600 },
    ]);
    if (over) return fail("Too many attempts. Wait a few minutes and try again.", 429);
  } catch {
    /* fail open */
  }

  const conn = new Connection(mainnetRpcUrl(), "confirmed");
  let decimals: number;
  try {
    decimals = (await readMint(conn, new PublicKey(body.baseMint))).mint.decimals;
  } catch {
    return fail("That address is not an SPL token mint", 404);
  }

  const v = validatePoolInput(body, decimals);
  if (!v.ok) return fail(v.error);

  try {
    const signFirst = Boolean(body.signFirst || body.walletKind === "external");
    const r = await buildDammV2PoolTx({
      conn,
      owner,
      baseMint: new PublicKey(v.value.baseMint),
      quote: v.value.quote,
      baseRaw: v.baseRaw,
      quoteRaw: v.quoteRaw,
      feeBps: v.value.feeBps,
      lockLiquidity: v.value.lockLiquidity,
      skipPartialSign: signFirst,
    });
    const cosignToken = signFirst
      ? await sealCosignToken({
          tx: r.transaction,
          userPubkey: owner.toBase58(),
          ephemeralKeypairs: [r.positionNftKeypair],
        })
      : undefined;

    void notifyEvent(
      {
        kind: "pool_build",
        emoji: "🌊",
        title: "DAMM v2 pool: tx built",
        fields: {
          mint: v.value.baseMint,
          quote: v.value.quote,
          base: v.value.baseAmount,
          quoteAmount: v.value.quoteAmount,
          feeBps: String(v.value.feeBps),
          lock: v.value.lockLiquidity ? "yes" : "no",
          pool: r.pool,
          owner: `${owner.toBase58().slice(0, 4)}…${owner.toBase58().slice(-4)}`,
        },
      },
      { req },
    );

    return NextResponse.json({
      ok: true,
      transaction: r.transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      ...(cosignToken ? { cosignToken } : {}),
      pool: r.pool,
      position: r.position,
      positionNft: r.positionNft,
      price: r.price,
      initSqrtPrice: r.initSqrtPrice,
      liquidityDelta: r.liquidityDelta,
      baseAmount: r.baseAmount,
      quoteAmount: r.quoteAmount,
      quote: v.value.quote,
      feeBps: r.feeBps,
      lockLiquidity: r.lockLiquidity,
      estimatedRentLamports: r.estimatedRentLamports,
      blockhash: r.blockhash,
      lastValidBlockHeight: r.lastValidBlockHeight,
      meteoraUrl: meteoraPoolUrl(r.pool),
      jupiterUrl: jupiterBuyUrl(v.value.baseMint),
    });
  } catch (e) {
    if (e instanceof UserFacing) return fail(e.message, 400);
    console.error("pool build failed", redactRpcError(e));
    return fail("Could not prepare this pool. Try again.", 502);
  }
}
