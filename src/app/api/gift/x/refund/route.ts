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
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";
import { sendAndConfirmV1Transaction } from "@/lib/solana-v1-tx";
import {
  buildXGiftSweepV1Tx,
  checkRefundAuthorization,
  xGiftRefundMemo,
  type SweepTokenBalance,
} from "@/lib/x-gifts";
import { decryptEscrowSeed } from "@/lib/x-gifts-crypto";
import {
  completeXGiftRefund,
  getXGiftById,
  lockXGiftForRefund,
  revertXGiftRefundLock,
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
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const giftId = typeof body.giftId === "string" ? body.giftId.trim() : typeof body.id === "string" ? body.id.trim() : "";
  if (!giftId || giftId.length > 64) {
    return NextResponse.json({ ok: false, error: "Gift id required" }, { status: 400 });
  }

  const gift = await getXGiftById(giftId);
  if (!gift) {
    return NextResponse.json({ ok: false, error: "Gift not found" }, { status: 404 });
  }

  const proof = walletAuthFromRequest(req.headers, body);
  const auth = verifyWalletAuth({
    action: "x-gift-refund",
    resource: gift.id,
    proof,
    expectedWallet: gift.sender,
  });
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `x-gift-refund:ip:${ip}`, limit: 15, windowSec: 60 },
      { key: `x-gift-refund:wallet:${auth.wallet}`, limit: 10, windowSec: 60 },
    ]);
    if (over) {
      return NextResponse.json(
        { ok: false, error: "Too many refund attempts — wait a minute" },
        { status: 429 },
      );
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Rate limit store unavailable" },
      { status: 503 },
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const refundCheck = checkRefundAuthorization(gift, auth.wallet, nowSec);
  if (!refundCheck.ok) {
    return NextResponse.json(
      { ok: false, error: refundCheck.error },
      { status: refundCheck.status },
    );
  }

  const locked = await lockXGiftForRefund(gift.id, auth.wallet, nowSec);
  if (!locked) {
    return NextResponse.json(
      { ok: false, error: "Gift is already being refunded or is no longer refundable" },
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
    const memo = xGiftRefundMemo(gift.id);

    broadcastStarted = true;
    const signature = await sendAndConfirmV1Transaction(
      rpc,
      (recentBlockhash) =>
        buildXGiftSweepV1Tx({
          giftKeypair,
          destination: new PublicKey(gift.sender),
          lamports,
          tokens,
          coreAssets,
          cnftAssets,
          memo,
          recentBlockhash,
          feePayerKeypair: feePayer,
        }),
      { maxAttempts: 2, label: "X gift refund" },
    );

    await completeXGiftRefund(gift.id, signature);

    return NextResponse.json({
      ok: true,
      signature,
      refundedTo: gift.sender,
      sponsored: Boolean(feePayer),
    });
  } catch (e) {
    if (!broadcastStarted) {
      await revertXGiftRefundLock(gift.id).catch(() => {});
    } else {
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
          await revertXGiftRefundLock(gift.id).catch(() => {});
        }
      } catch {
        /* leave locked if uncertain */
      }
    }
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Failed to refund X gift") },
      { status: 500 },
    );
  }
}
