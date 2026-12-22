import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import { rpcUrlFor } from "@/lib/rpc-server";
import { buildGiftFundingInstructions, isNativeGiftToken, type GiftToken } from "@/lib/gift-link";
import { redactRpcError } from "@/lib/redact-error";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";
import { buildMemoInstruction, buildXGiftFundingV1Tx, xGiftFundMemo } from "@/lib/x-gifts";
import { getXGiftById } from "@/lib/x-gifts-db";
import { inspectMintPnftMeta, isNftTokenHolding } from "@/lib/nft-gift";

export const dynamic = "force-dynamic";

/**
 * POST /api/gift/x/fund-tx  { giftId }
 * Rebuilds the unsigned funding transaction(s) for an awaiting_funding X gift so the
 * sender can complete funding later from /gift/x. Requires sender wallet-signature auth.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  const giftId = typeof body.giftId === "string" ? body.giftId.trim() : "";
  if (!giftId || giftId.length > 64) {
    return NextResponse.json({ ok: false, error: "Gift id required" }, { status: 400 });
  }
  const gift = await getXGiftById(giftId);
  if (!gift) return NextResponse.json({ ok: false, error: "Gift not found" }, { status: 404 });

  const auth = verifyWalletAuth({
    action: "x-gift-fund",
    resource: gift.id,
    proof: walletAuthFromRequest(req.headers, body),
    expectedWallet: gift.sender,
  });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });

  if (gift.status !== "awaiting_funding") {
    return NextResponse.json(
      { ok: false, error: "This gift is not awaiting funding", status: gift.status },
      { status: 409 },
    );
  }

  try {
    const connection = new Connection(rpcUrlFor(gift.network), "confirmed");
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const sender = new PublicKey(gift.sender);
    const giftPubkey = new PublicKey(gift.giftPubkey);
    const amountBase = BigInt(gift.amountBase);
    const tokenArg: GiftToken =
      isNativeGiftToken(gift.token) && !gift.mint ? "SOL" : gift.token === "USDC" ? "USDC" : (gift.mint as string);

    let isPnft = false;
    let ruleSet: string | null = null;
    if (gift.mint && isNftTokenHolding({ decimals: gift.decimals, amount: amountBase })) {
      const pnftMeta = await inspectMintPnftMeta(connection, new PublicKey(gift.mint));
      if (pnftMeta?.isPnft) {
        isPnft = true;
        ruleSet = pnftMeta.ruleSet;
      }
    }

    const v1 = buildXGiftFundingV1Tx({
      giftId: gift.id,
      recipientHandle: gift.recipientHandle,
      sender,
      giftPubkey,
      amountBase,
      token: tokenArg,
      network: gift.network,
      decimals: gift.decimals,
      programId: gift.programId ?? undefined,
      isPnft,
      ruleSet,
      recentBlockhash: blockhash,
    });
    const legacyIxs = buildGiftFundingInstructions(sender, giftPubkey, amountBase, tokenArg, gift.network, {
      decimals: gift.decimals,
      programId: gift.programId ?? undefined,
      isPnft,
      ruleSet,
    });
    legacyIxs.push(buildMemoInstruction(xGiftFundMemo(gift.id, gift.recipientHandle)));
    const legacyTx = new Transaction({ feePayer: sender, recentBlockhash: blockhash })
      .add(...legacyIxs)
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");

    return NextResponse.json({
      ok: true,
      id: gift.id,
      tx: v1.base64,
      legacyTx,
      blockhash,
      lastValidBlockHeight,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Could not build the funding transaction") },
      { status: 500 },
    );
  }
}
