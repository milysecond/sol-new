import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getAsset, toNftCard } from "@/lib/helius-das";
import { redactRpcError } from "@/lib/redact-error";
import {
  fetchParsedMints,
  fetchRawAccounts,
} from "@/lib/gift-nft-server";
import {
  METAPLEX_BUBBLEGUM_PROGRAM_ID,
  METAPLEX_CORE_PROGRAM_ID,
  classifyGiftNftKind,
  findMetadataPda,
  isCnftDasAsset,
  isCoreDasAsset,
  looksLikeImageUrl,
  parseCoreAssetAccount,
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
 * Resolves NFT artwork, name, collection, program, and kind (SPL, Token-2022,
 * pNFT, Metaplex Core, or Bubblegum cNFT) for claim & gift preview pages.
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
    const [mintAccounts, rawPair, dasAsset] = await Promise.all([
      fetchParsedMints(network, [mint]),
      fetchRawAccounts(network, [pda, mint]),
      getAsset(mint, network).catch(() => null),
    ]);

    const mintAcc = mintAccounts.get(mint);
    const rawMeta = rawPair[0];
    const rawSelf = rawPair[1];
    const dasCard = dasAsset ? toNftCard(dasAsset) : null;

    const coreProgram = METAPLEX_CORE_PROGRAM_ID.toBase58();
    const bgProgram = METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58();

    // 1. Metaplex Core asset
    const isCoreOnChain = mintAcc?.owner === coreProgram;
    const isCoreDas = dasAsset
      ? isCoreDasAsset({
          compressed: dasAsset.compression?.compressed,
          interface: dasAsset.interface,
        })
      : false;

    if (isCoreOnChain || isCoreDas) {
      const parsedCore =
        isCoreOnChain && rawSelf ? parseCoreAssetAccount(rawSelf) : null;
      const collectionAddress =
        parsedCore?.collectionAddress ?? dasCard?.collectionAddress ?? null;
      let image = sanitizeNftImageUrl(dasCard?.image);
      let name =
        dasCard?.name?.trim() || parsedCore?.name?.trim() || shortMint(mint);
      let collection = dasCard?.collection ?? collectionAddress;
      const symbol = dasCard?.symbol?.trim() || "CORE";

      const uri = parsedCore?.uri || dasAsset?.content?.json_uri;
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
        collectionAddress,
        programId: coreProgram,
        kind: "core",
        isPnft: false,
        ruleSet: null,
      };
      return NextResponse.json(
        {
          ok: true,
          decimals: 0,
          owner: parsedCore?.owner ?? dasCard?.owner ?? null,
          nft,
        },
        { headers: noStore },
      );
    }

    // 2. Bubblegum compressed NFT (cNFT)
    if (
      dasAsset &&
      isCnftDasAsset({
        compressed: dasAsset.compression?.compressed,
        interface: dasAsset.interface,
      })
    ) {
      const nft: GiftNftItem = {
        mint,
        name: dasCard?.name?.trim() || shortMint(mint),
        symbol: dasCard?.symbol?.trim() || "cNFT",
        image: sanitizeNftImageUrl(dasCard?.image),
        collection: dasCard?.collection ?? dasCard?.collectionAddress ?? null,
        collectionAddress: dasCard?.collectionAddress ?? null,
        programId: bgProgram,
        kind: "cnft",
        isPnft: false,
        ruleSet: null,
        tree: dasCard?.tree ?? null,
        leafId: typeof dasCard?.leafId === "number" ? dasCard.leafId : null,
      };
      return NextResponse.json(
        {
          ok: true,
          decimals: 0,
          owner: dasCard?.owner ?? null,
          nft,
        },
        { headers: noStore },
      );
    }

    // 3. Standard SPL / Token-2022 / pNFT
    const t22 = TOKEN_2022_PROGRAM_ID.toBase58();
    const programId = mintAcc?.owner === t22 ? t22 : TOKEN_PROGRAM_ID.toBase58();
    const decimals = mintAcc?.decimals ?? 0;

    const parsedMeta = rawMeta ? parseMetaplexMetadataAccount(rawMeta) : null;
    const t22Meta = parseToken2022EmbeddedMetadata(mintAcc?.extensions);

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
