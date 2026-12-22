import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getAssetBatch, toNftCard } from "@/lib/helius-das";
import { redactRpcError } from "@/lib/redact-error";
import {
  fetchParsedMints,
  fetchRawAccounts,
} from "@/lib/gift-nft-server";
import {
  classifyGiftNftKind,
  findMetadataPda,
  looksLikeImageUrl,
  parseMetaplexMetadataAccount,
  parseToken2022EmbeddedMetadata,
  sanitizeNftImageUrl,
  type GiftNftItem,
} from "@/lib/nft-gift";
import type { Network } from "@/lib/network";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function shortMint(mint: string): string {
  return mint.slice(0, 4) + "…" + mint.slice(-4);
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
  const mint = mintPk.toBase58();

  try {
    const pda = findMetadataPda(mintPk).toBase58();
    // RPC reads fail over across the pool (primary mainnet RPC can be rate limited).
    const [mintAccounts, metaAccounts, dasBatch] = await Promise.all([
      fetchParsedMints(network, [mint]),
      fetchRawAccounts(network, [pda]),
      network === "mainnet"
        ? getAssetBatch([mint]).catch(() => [])
        : Promise.resolve([]),
    ]);

    const mintAcc = mintAccounts.get(mint);
    const t22 = TOKEN_2022_PROGRAM_ID.toBase58();
    const programId = mintAcc?.owner === t22 ? t22 : TOKEN_PROGRAM_ID.toBase58();
    const decimals = mintAcc?.decimals ?? 0;

    const rawMeta = metaAccounts[0];
    const parsedMeta = rawMeta ? parseMetaplexMetadataAccount(rawMeta) : null;
    const t22Meta = parseToken2022EmbeddedMetadata(mintAcc?.extensions);

    const dasAsset = dasBatch[0] ?? null;
    const dasCard = dasAsset ? toNftCard(dasAsset) : null;
    const dasIsPnft =
      (dasAsset?.interface || "").toLowerCase() === "programmablenft";
    const isPnft = Boolean(parsedMeta?.isPnft || dasIsPnft);
    const ruleSet = parsedMeta?.ruleSet ?? null;
    const kind = classifyGiftNftKind({ isPnft, programId });

    let image = sanitizeNftImageUrl(dasCard?.image);
    let name =
      dasCard?.name?.trim() ||
      parsedMeta?.name?.trim() ||
      t22Meta?.name ||
      shortMint(mint);
    let collection = dasCard?.collection ?? null;
    const symbol =
      dasCard?.symbol?.trim() ||
      parsedMeta?.symbol?.trim() ||
      t22Meta?.symbol ||
      (isPnft ? "pNFT" : "NFT");

    // Fallback to off-chain metadata uri when DAS has no image (e.g. devnet)
    const uri = parsedMeta?.uri || t22Meta?.uri;
    if ((!image || name === shortMint(mint)) && uri) {
      const safeUri = sanitizeNftImageUrl(uri);
      if (safeUri && looksLikeImageUrl(safeUri)) {
        if (!image) image = safeUri;
      } else if (safeUri) {
        try {
          const r = await fetch(safeUri, {
            signal: AbortSignal.timeout(3_500),
            headers: { Accept: "application/json" },
          });
          const ct = r.headers.get("content-type") || "";
          if (r.ok && ct.startsWith("image/")) {
            if (!image) image = safeUri;
          } else if (r.ok) {
            const j = (await r.json()) as {
              image?: string;
              name?: string;
              collection?: { name?: string } | string;
            };
            if (!image) image = sanitizeNftImageUrl(j.image);
            if (j.name && name === shortMint(mint)) name = j.name.trim();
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
      mint,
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
