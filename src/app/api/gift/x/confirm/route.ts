import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import { isNativeGiftToken } from "@/lib/gift-link";
import { redactRpcError } from "@/lib/redact-error";
import { getXGiftById, markXGiftFunded, toPublicXGift } from "@/lib/x-gifts-db";
import {
  METAPLEX_BUBBLEGUM_PROGRAM_ID,
  METAPLEX_CORE_PROGRAM_ID,
} from "@/lib/nft-gift";
import { resolveCoreAssetServer } from "@/lib/gift-nft-server";
import { getAsset } from "@/lib/helius-das";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id || id.length > 64) {
    return NextResponse.json({ ok: false, error: "Gift id required" }, { status: 400 });
  }

  const fundingSig =
    typeof body.fundingSig === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(body.fundingSig.trim())
      ? body.fundingSig.trim()
      : null;

  const row = await getXGiftById(id);
  if (!row) {
    return NextResponse.json({ ok: false, error: "Gift not found" }, { status: 404 });
  }

  if (row.status === "funded" || row.status === "claimed" || row.status === "refunded") {
    return NextResponse.json({ ok: true, gift: toPublicXGift(row) });
  }
  if (row.status !== "awaiting_funding") {
    return NextResponse.json({ ok: false, error: "Gift is not awaiting funding" }, { status: 409 });
  }

  try {
    const connection = new Connection(rpcUrlFor(row.network), "confirmed");
    const giftPk = new PublicKey(row.giftPubkey);
    const expected = BigInt(row.amountBase);
    let funded = false;

    if (isNativeGiftToken(row.token) && !row.mint) {
      const bal = await connection.getBalance(giftPk, "confirmed");
      funded = BigInt(bal) >= expected;
    } else if (row.mint && row.programId === METAPLEX_CORE_PROGRAM_ID.toBase58()) {
      const core = await resolveCoreAssetServer(connection, row.network, row.mint);
      funded = Boolean(core && core.owner === row.giftPubkey);
    } else if (row.mint && row.programId === METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()) {
      const das = await getAsset(row.mint, row.network);
      funded = Boolean(das?.ownership?.owner === row.giftPubkey);
    } else if (row.mint) {
      const mintPk = new PublicKey(row.mint);
      const programPk = row.programId ? new PublicKey(row.programId) : TOKEN_PROGRAM_ID;
      const ata = getAssociatedTokenAddressSync(mintPk, giftPk, false, programPk);
      try {
        const bal = await connection.getTokenAccountBalance(ata, "confirmed");
        funded = BigInt(bal.value.amount) >= expected;
      } catch {
        funded = false;
      }
    }

    if (!funded) {
      return NextResponse.json(
        { ok: false, error: "Funding not confirmed on-chain yet — please retry in a few seconds" },
        { status: 409 },
      );
    }

    await markXGiftFunded(row.id, fundingSig);
    const updated = await getXGiftById(row.id);
    return NextResponse.json({
      ok: true,
      gift: updated ? toPublicXGift(updated) : toPublicXGift({ ...row, status: "funded", fundingSig }),
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Could not verify gift funding on-chain") },
      { status: 500 },
    );
  }
}
