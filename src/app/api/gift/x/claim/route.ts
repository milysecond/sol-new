import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import {
  inspectMintPnftMeta,
  isNftTokenHolding,
  type CnftTransferProof,
} from "@/lib/nft-gift";
import {
  inspectEscrowCoreAndCnftAssets,
  type EscrowCoreAsset,
} from "@/lib/gift-nft-server";
import type { Network } from "@/lib/network";
import { rpcUrlFor } from "@/lib/rpc-server";
import { loadUsableSponsorFeePayer } from "@/lib/fee-payer";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { sendAndConfirmV1Transaction } from "@/lib/solana-v1-tx";
import {
  buildXGiftSweepV1Tx,
  checkClaimAuthorization,
  xGiftClaimMemo,
  type SweepTokenBalance,
} from "@/lib/x-gifts";
import {
  decryptEscrowSeed,
  verifyXSessionToken,
  X_SESSION_COOKIE,
} from "@/lib/x-gifts-crypto";
import {
  completeXGiftClaim,
  getXGiftById,
  lockXGiftForClaim,
  revertXGiftClaimLock,
} from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

async function inspectEscrowBalances(
  connection: Connection,
  giftPubkey: PublicKey,
  network: Network,
  hint?: { mint?: string | null; programId?: string | null },
): Promise<{
  lamports: number;
  tokens: SweepTokenBalance[];
  coreAssets: EscrowCoreAsset[];
  cnftAssets: CnftTransferProof[];
}> {
  const [lamports, spl, t22] = await Promise.all([
    connection.getBalance(giftPubkey, "confirmed"),
    connection.getParsedTokenAccountsByOwner(giftPubkey, { programId: TOKEN_PROGRAM_ID }, "confirmed"),
    connection.getParsedTokenAccountsByOwner(giftPubkey, { programId: TOKEN_2022_PROGRAM_ID }, "confirmed"),
  ]);

  const tokens: SweepTokenBalance[] = [];
  for (const [programId, list] of [
    [TOKEN_PROGRAM_ID.toBase58(), spl.value],
    [TOKEN_2022_PROGRAM_ID.toBase58(), t22.value],
  ] as const) {
    for (const acc of list) {
      const parsed = (acc.account.data as { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string; decimals?: number } } } })?.parsed?.info;
      if (!parsed?.mint || !parsed.tokenAmount?.amount) continue;
      const amt = BigInt(parsed.tokenAmount.amount);
      if (amt <= BigInt(0)) continue;
      const dec = parsed.tokenAmount.decimals ?? 0;
      let isPnft = false;
      let ruleSet: string | null = null;
      if (isNftTokenHolding({ decimals: dec, amount: amt })) {
        const pnftMeta = await inspectMintPnftMeta(connection, new PublicKey(parsed.mint));
        if (pnftMeta?.isPnft) {
          isPnft = true;
          ruleSet = pnftMeta.ruleSet;
        }
      }
      tokens.push({
        mint: parsed.mint,
        amount: amt,
        decimals: dec,
        programId,
        isPnft,
        ruleSet,
      });
    }
  }
  const { coreAssets, cnftAssets } = await inspectEscrowCoreAndCnftAssets(
    connection,
    network,
    giftPubkey,
    hint,
  );
  return { lamports, tokens, coreAssets, cnftAssets };
}

export async function POST(req: NextRequest) {
  const sessionToken = req.cookies.get(X_SESSION_COOKIE)?.value;
  const session = await verifyXSessionToken(sessionToken);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Sign in with X to claim this gift" },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const giftId = typeof body.giftId === "string" ? body.giftId.trim() : typeof body.id === "string" ? body.id.trim() : "";
  const destinationStr = typeof body.destination === "string" ? body.destination.trim() : "";
  if (!giftId || giftId.length > 64) {
    return NextResponse.json({ ok: false, error: "Gift id required" }, { status: 400 });
  }

  let destination: PublicKey;
  try {
    destination = new PublicKey(destinationStr);
  } catch {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana destination address" }, { status: 400 });
  }

  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `x-gift-claim:ip:${ip}`, limit: 15, windowSec: 60 },
      { key: `x-gift-claim:xid:${session.xId}`, limit: 10, windowSec: 60 },
    ]);
    if (over) {
      return NextResponse.json(
        { ok: false, error: "Too many claim attempts — wait a minute" },
        { status: 429 },
      );
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Rate limit store unavailable" },
      { status: 503 },
    );
  }

  const gift = await getXGiftById(giftId);
  if (!gift) {
    return NextResponse.json({ ok: false, error: "Gift not found" }, { status: 404 });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const authCheck = checkClaimAuthorization(gift, session, nowSec);
  if (!authCheck.ok) {
    return NextResponse.json({ ok: false, error: authCheck.error }, { status: authCheck.status });
  }

  // Atomically lock funded -> claiming and bind recipient_x_id
  const locked = await lockXGiftForClaim(gift.id, session.xId, nowSec);
  if (!locked) {
    return NextResponse.json(
      { ok: false, error: "This gift is already being claimed or is no longer available" },
      { status: 409 },
    );
  }

  let broadcastStarted = false;
  try {
    const seed = await decryptEscrowSeed(gift.encSeed, gift.encIv, gift.id);
    const giftKeypair = Keypair.fromSeed(seed);
    if (giftKeypair.publicKey.toBase58() !== gift.giftPubkey) {
      throw new Error("Escrow keypair mismatch");
    }

    const rpc = rpcUrlFor(gift.network);
    const connection = new Connection(rpc, "confirmed");
    const { lamports, tokens, coreAssets, cnftAssets } = await inspectEscrowBalances(
      connection,
      giftKeypair.publicKey,
      gift.network,
      { mint: gift.mint, programId: gift.programId },
    );
    if (lamports === 0 && tokens.length === 0 && coreAssets.length === 0 && cnftAssets.length === 0) {
      throw new Error("Gift escrow is empty on-chain");
    }

    const feePayer = await loadUsableSponsorFeePayer(connection);
    const memo = xGiftClaimMemo(gift.id, gift.recipientHandle);

    broadcastStarted = true;
    const signature = await sendAndConfirmV1Transaction(
      rpc,
      (recentBlockhash) =>
        buildXGiftSweepV1Tx({
          giftKeypair,
          destination,
          lamports,
          tokens,
          coreAssets,
          cnftAssets,
          memo,
          recentBlockhash,
          feePayerKeypair: feePayer,
        }),
      { maxAttempts: 2, label: "X gift claim" },
    );

    await completeXGiftClaim(gift.id, destination.toBase58(), signature);

    return NextResponse.json({
      ok: true,
      signature,
      claimedBy: destination.toBase58(),
      sponsored: Boolean(feePayer),
    });
  } catch (e) {
    // Safely revert lock if broadcast failed before landing on-chain
    if (!broadcastStarted) {
      await revertXGiftClaimLock(gift.id).catch(() => {});
    } else {
      // Check if escrow still holds funds; if so, revert lock so recipient can retry
      try {
        const rpc = rpcUrlFor(gift.network);
        const connection = new Connection(rpc, "confirmed");
        const { lamports, tokens, coreAssets, cnftAssets } = await inspectEscrowBalances(
          connection,
          new PublicKey(gift.giftPubkey),
          gift.network,
          { mint: gift.mint, programId: gift.programId },
        );
        if (lamports > 0 || tokens.length > 0 || coreAssets.length > 0 || cnftAssets.length > 0) {
          await revertXGiftClaimLock(gift.id).catch(() => {});
        }
      } catch {
        /* leave locked if uncertain to avoid double-spend */
      }
    }
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Failed to claim X gift") },
      { status: 500 },
    );
  }
}
