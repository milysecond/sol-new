import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getMint,
} from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import { getAssetBatch, toNftCard } from "@/lib/helius-das";
import { redactRpcError } from "@/lib/redact-error";
import {
  classifyGiftNftKind,
  inspectMintPnftMeta,
  sanitizeNftImageUrl,
  type GiftNftItem,
} from "@/lib/nft-gift";
import type { Network } from "@/lib/network";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function shortMint(mint: string): string {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

/**
 * GET /api/gift/nft-meta?mint=<pubkey>&network=<mainnet|devnet>
 * Resolves NFT artwork, name, collection, token program, and pNFT status for
 * claim & gift preview pages.
 */
export async function GET(req: NextRequest) {
  const mintStr = (req.nextUrl.searchParams.get("mint") || "").trim();
  const network: Network =
    req.nextUrl.searchParams.get("network") === "devnet" ? "devnet" : "mainnet";

  let mintPk: PublicKey;
  try {
    mintPk = new PublicKey(mintStr);
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid mint address" },
      { status: 400, headers: noStore },
    );
  }

  try {
    const connection = new Connection(rpcUrlFor(network), "confirmed");

    // Resolve on-chain mint program & decimals
    let programId = TOKEN_PROGRAM_ID.toBase58();
    let decimals = 0;
    for (const pid of [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID]) {
      try {
        const m = await getMint(connection, mintPk, "confirmed", pid);
        programId = pid.toBase58();
        decimals = m.decimals;
        break;
      } catch {
        /* try next */
      }
    }

    const [parsedMeta, dasBatch] = await Promise.all([
      inspectMintPnftMeta(connection, mintPk),
      network === "mainnet"
        ? getAssetBatch([mintStr]).catch(() => [])
        : Promise.resolve([]),
    ]);

    const dasAsset = dasBatch[0] ?? null;
    const dasCard = dasAsset ? toNftCard(dasAsset) : null;
    const dasIsPnft =
      (dasAsset?.interface || "").toLowerCase() === "programmablenft";
    const isPnft = Boolean(parsedMeta?.isPnft || dasIsPnft);
    const ruleSet = parsedMeta?.ruleSet ?? null;
    const kind = classifyGiftNftKind({ isPnft, programId });

    let image = sanitizeNftImageUrl(dasCard?.image);
    let name =
      dasCard?.name?.trim() || parsedMeta?.name?.trim() || shortMint(mintStr);
    let collection = dasCard?.collection ?? null;
    const symbol =
      dasCard?.symbol?.trim() ||
      parsedMeta?.symbol?.trim() ||
      (isPnft ? "pNFT" : "NFT");

    // Fallback to off-chain JSON URI when DAS has no image (e.g. devnet)
    if (!image && parsedMeta?.uri) {
      const safeUri = sanitizeNftImageUrl(parsedMeta.uri);
      if (safeUri) {
        try {
          const r = await fetch(safeUri, {
            signal: AbortSignal.timeout(3_500),
            headers: { Accept: "application/json" },
          });
          if (r.ok) {
            const j = (await r.json()) as {
              image?: string;
              name?: string;
              collection?: { name?: string } | string;
            };
            image = sanitizeNftImageUrl(j.image);
            if (j.name && name === shortMint(mintStr)) name = j.name.trim();
            if (!collection && j.collection) {
              collection =
                typeof j.collection === "string"
                  ? j.collection.trim()
                  : j.collection.name?.trim() ?? null;
            }
          }
        } catch {
          /* ignore */
        }
      }
    }

    const nft: GiftNftItem = {
      mint: mintStr,
      name,
      symbol,
      image,
      collection,
      programId,
      kind,
      isPnft,
      ruleSet,
    };

    return NextResponse.json(
      { ok: true, decimals, nft },
      { headers: noStore },
    );
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Failed to load NFT metadata") },
      { status: 500, headers: noStore },
    );
  }
}
