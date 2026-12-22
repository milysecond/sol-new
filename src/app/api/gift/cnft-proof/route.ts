import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  fetchCnftTransferProofServer,
  giftNftConnection,
} from "@/lib/gift-nft-server";
import { redactRpcError } from "@/lib/redact-error";
import type { Network } from "@/lib/network";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/**
 * GET /api/gift/cnft-proof?id=<assetId>&network=<mainnet|devnet>
 * Returns a fresh Bubblegum cNFT transfer proof (DAS getAsset + getAssetProof
 * + on-chain Merkle tree canopyDepth) for client-side gift-link funding or
 * claiming/reclaiming.
 */
export async function GET(req: NextRequest) {
  const id = (
    req.nextUrl.searchParams.get("id") ||
    req.nextUrl.searchParams.get("assetId") ||
    ""
  ).trim();
  const network: Network =
    req.nextUrl.searchParams.get("network") === "devnet" ? "devnet" : "mainnet";

  try {
    new PublicKey(id);
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid cNFT asset ID" },
      { status: 400, headers: noStore },
    );
  }

  try {
    const connection = await giftNftConnection(network);
    const proof = await fetchCnftTransferProofServer(connection, network, id);
    if (!proof) {
      return NextResponse.json(
        { ok: false, error: "Could not load cNFT Merkle proof" },
        { status: 404, headers: noStore },
      );
    }
    return NextResponse.json({ ok: true, proof }, { headers: noStore });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Failed to load cNFT proof") },
      { status: 500, headers: noStore },
    );
  }
}
