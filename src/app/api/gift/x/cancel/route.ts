import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import { isNativeGiftToken } from "@/lib/gift-link";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";
import { checkCancelEligibility } from "@/lib/x-gifts";
import {
  cancelAwaitingXGift,
  getXGiftById,
  markXGiftFunded,
  toPublicXGift,
} from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

/**
 * POST /api/gift/x/cancel  { giftId }
 * Cancels an unfunded X gift draft (awaiting_funding -> canceled) for its sender.
 * Requires the same wallet-signature auth as refund (action "x-gift-cancel", resource = gift id).
 * Safety: never cancels if funds arrived on-chain; recovers such drafts to "funded" instead.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const giftId =
    typeof body.giftId === "string" ? body.giftId.trim() : typeof body.id === "string" ? body.id.trim() : "";
  if (!giftId || giftId.length > 64) {
    return NextResponse.json({ ok: false, error: "Gift id required" }, { status: 400 });
  }

  const gift = await getXGiftById(giftId);
  if (!gift) {
    return NextResponse.json({ ok: false, error: "Gift not found" }, { status: 404 });
  }

  const proof = walletAuthFromRequest(req.headers, body);
  const auth = verifyWalletAuth({
    action: "x-gift-cancel",
    resource: gift.id,
    proof,
    expectedWallet: gift.sender,
  });
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }
  const senderWallet = typeof body.senderWallet === "string" ? body.senderWallet.trim() : auth.wallet;
  if (senderWallet !== gift.sender) {
    return NextResponse.json({ ok: false, error: "Only the original sender can cancel this gift" }, { status: 403 });
  }

  if (gift.status === "canceled") {
    return NextResponse.json({ ok: true, canceled: true, gift: toPublicXGift(gift) });
  }
  const eligibility = checkCancelEligibility(gift, auth.wallet);
  if (!eligibility.ok) {
    return NextResponse.json({ ok: false, error: eligibility.error }, { status: eligibility.status });
  }

  try {
    const over = await hitRateLimits([
      { key: `x-gift-cancel:ip:${clientIpFrom(req.headers)}`, limit: 30, windowSec: 60 },
    ]);
    if (over) {
      return NextResponse.json({ ok: false, error: "Too many requests — wait a minute" }, { status: 429 });
    }
  } catch {
    /* non-critical */
  }

  try {
    const connection = new Connection(rpcUrlFor(gift.network), "confirmed");
    const giftPk = new PublicKey(gift.giftPubkey);

    // CRITICAL: check on-chain funds before wiping anything.
    const lamports = await connection.getBalance(giftPk, "confirmed");
    let tokenAmount = BigInt(0);
    if (!(isNativeGiftToken(gift.token) && !gift.mint) && gift.mint) {
      const programPk = gift.programId ? new PublicKey(gift.programId) : TOKEN_PROGRAM_ID;
      const ata = getAssociatedTokenAddressSync(new PublicKey(gift.mint), giftPk, false, programPk);
      try {
        const bal = await connection.getTokenAccountBalance(ata, "confirmed");
        tokenAmount = BigInt(bal.value.amount);
      } catch {
        tokenAmount = BigInt(0); // ATA does not exist
      }
    }
    // A funding tx that landed but isn't visible in balances yet, or already moved on.
    const sigs = await connection.getSignaturesForAddress(giftPk, { limit: 20 }, "confirmed");
    const successfulSig = sigs.find((s) => s.err === null);

    if (lamports > 0 || tokenAmount > BigInt(0) || successfulSig) {
      const fundedEnough = isNativeGiftToken(gift.token) && !gift.mint
        ? BigInt(lamports) >= BigInt(gift.amountBase)
        : tokenAmount >= BigInt(gift.amountBase);
      if (fundedEnough) {
        await markXGiftFunded(gift.id, successfulSig?.signature ?? null);
        const updated = await getXGiftById(gift.id);
        return NextResponse.json({
          ok: false,
          fundedOnChain: true,
          recovered: true,
          gift: updated ? toPublicXGift(updated) : undefined,
          error: "Funds already arrived on-chain for this gift — it's now active. Refresh to manage it.",
        }, { status: 409 });
      }
      return NextResponse.json({
        ok: false,
        fundedOnChain: true,
        error: "Funds already arrived on-chain for this gift — refresh to manage or refund it.",
      }, { status: 409 });
    }

    const canceled = await cancelAwaitingXGift(gift.id, gift.sender);
    if (!canceled) {
      return NextResponse.json(
        { ok: false, error: "Gift is no longer awaiting funding — refresh to see its status" },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, canceled: true, id: gift.id });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Could not check the gift on-chain — try again") },
      { status: 500 },
    );
  }
}
