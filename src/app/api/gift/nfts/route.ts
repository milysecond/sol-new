import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getAssetsByOwner } from "@/lib/helius-das";
import { redactRpcError } from "@/lib/redact-error";
import {
  fetchParsedMints,
  fetchRawAccounts,
  listOwnerTokenNftsWithFallback,
  type OwnerTokenNftHolding,
} from "@/lib/gift-nft-server";
import {
  classifyGiftNftKind,
  findMetadataPda,
  looksLikeImageUrl,
  parseMetaplexMetadataAccount,
  parseToken2022EmbeddedMetadata,
  sanitizeNftImageUrl,
  unionRpcAndDasGiftNfts,
  type DasGiftCandidate,
  type GiftNftItem,
} from "@/lib/nft-gift";
import type { Network } from "@/lib/network";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function shortMint(mint: string): string {
  return mint.slice(0, 4) + "…" + mint.slice(-4);
}

type OffchainMeta = {
  image: string | null;
  name?: string;
  collection?: string | null;
};

/**
 * Fetch off-chain metadata JSON from a metadata uri. If the uri itself points
 * directly at an image (e.g. Meteora Position NFTs use a .png uri), use it as
 * the artwork.
 */
async function fetchOffchainJsonMeta(uri: string): Promise<OffchainMeta> {
  const safeUri = sanitizeNftImageUrl(uri);
  if (!safeUri) return { image: null };
  if (looksLikeImageUrl(safeUri)) return { image: safeUri };
  try {
    const res = await fetch(safeUri, {
      signal: AbortSignal.timeout(3_500),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { image: null };
    const ct = res.headers.get("content-type") || "";
    if (ct.startsWith("image/")) return { image: safeUri };
    const j = (await res.json()) as {
      image?: string;
      name?: string;
      collection?: { name?: string } | string;
    };
    const col =
      typeof j.collection === "string"
        ? j.collection
        : j.collection?.name ?? null;
    return {
      image: sanitizeNftImageUrl(j.image),
      name: typeof j.name === "string" ? j.name.trim() : undefined,
      collection: col ? col.trim() : null,
    };
  } catch {
    return { image: null };
  }
}

/**
 * GET /api/gift/nfts?owner=<pubkey>&network=<mainnet|devnet>
 * Returns giftable wallet-owned SPL NFTs, Token-2022 NFTs, and Metaplex pNFTs,
 * plus a count of detected unsupported NFTs (Core / compressed) for UI hints.
 */
export async function GET(req: NextRequest) {
  const owner = (req.nextUrl.searchParams.get("owner") || "").trim();
  const network: Network =
    req.nextUrl.searchParams.get("network") === "devnet" ? "devnet" : "mainnet";

  let ownerPk: PublicKey;
  try {
    ownerPk = new PublicKey(owner);
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid owner address" },
      { status: 400, headers: noStore },
    );
  }
  const ownerStr = ownerPk.toBase58();

  try {
    // 1. Token accounts via RPC with failover across the RPC pool.
    const [{ map: rpcNftMap, rpcOk }, dasResult] = await Promise.all([
      listOwnerTokenNftsWithFallback(network, ownerStr),
      network === "mainnet"
        ? getAssetsByOwner({ owner: ownerStr, page: 1, limit: 100 })
            .then((d) => d.items as DasGiftCandidate[])
            .catch((e) => {
              console.warn("[api/gift/nfts] DAS unavailable:", e);
              return [] as DasGiftCandidate[];
            })
        : Promise.resolve([] as DasGiftCandidate[]),
    ]);

    // 2. Union with Helius DAS so NFTs are not lost when RPC listing fails.
    const { mints, dasByMint, dasOnly, unsupportedCount } =
      unionRpcAndDasGiftNfts<OwnerTokenNftHolding>(rpcNftMap, dasResult);

    const mintList = mints.slice(0, 60);
    if (mintList.length === 0) {
      if (!rpcOk && dasResult.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Could not load wallet NFTs right now. Try again." },
          { status: 502, headers: noStore },
        );
      }
      return NextResponse.json(
        { ok: true, items: [], unsupportedCount },
        { headers: noStore },
      );
    }

    // 3. Mint accounts (program owner + Token-2022 extensions) and Metaplex PDAs.
    const pdas = mintList.map((m) =>
      findMetadataPda(new PublicKey(m)).toBase58(),
    );
    const [mintAccounts, metaAccounts] = await Promise.all([
      fetchParsedMints(network, mintList),
      fetchRawAccounts(network, pdas),
    ]);

    const t22 = TOKEN_2022_PROGRAM_ID.toBase58();
    const spl = TOKEN_PROGRAM_ID.toBase58();

    const items: GiftNftItem[] = [];
    const needOffchainFetch: Array<{ idx: number; uri: string }> = [];

    for (let i = 0; i < mintList.length; i++) {
      const mint = mintList[i]!;
      const dasCard = dasByMint.get(mint);
      const mintAcc = mintAccounts.get(mint);
      const rpcInfo = rpcNftMap.get(mint);

      let programId = rpcInfo?.programId ?? "";
      if (!programId && mintAcc) {
        programId = mintAcc.owner === t22 ? t22 : spl;
      }
      if (!programId) programId = spl;

      // DAS-only candidates must be real NFT mints (decimals 0).
      if (dasOnly.has(mint) && mintAcc && mintAcc.decimals !== null && mintAcc.decimals !== 0) {
        continue;
      }

      const rawMeta = metaAccounts[i];
      const parsedMeta = rawMeta ? parseMetaplexMetadataAccount(rawMeta) : null;
      const t22Meta = !parsedMeta
        ? parseToken2022EmbeddedMetadata(mintAcc?.extensions)
        : null;

      const dasIsPnft =
        (dasCard?.interface || "").toLowerCase() === "programmablenft";
      const isPnft = Boolean(parsedMeta?.isPnft || dasIsPnft);
      const ruleSet = parsedMeta?.ruleSet ?? null;
      const kind = classifyGiftNftKind({ isPnft, programId });

      const name =
        dasCard?.name?.trim() ||
        parsedMeta?.name?.trim() ||
        t22Meta?.name ||
        shortMint(mint);
      const symbol =
        dasCard?.symbol?.trim() ||
        parsedMeta?.symbol?.trim() ||
        t22Meta?.symbol ||
        (isPnft ? "pNFT" : "NFT");
      const image = sanitizeNftImageUrl(dasCard?.image);
      const collection = dasCard?.collection ?? null;

      items.push({
        mint,
        name,
        symbol,
        image,
        collection,
        programId,
        kind,
        isPnft,
        ruleSet,
      });

      const uri = parsedMeta?.uri || t22Meta?.uri;
      if (!image && uri && needOffchainFetch.length < 16) {
        needOffchainFetch.push({ idx: items.length - 1, uri });
      }
    }

    // Fetch off-chain metadata for NFTs missing DAS artwork (devnet / DAS fallback)
    if (needOffchainFetch.length > 0) {
      await Promise.all(
        needOffchainFetch.map(async ({ idx, uri }) => {
          const off = await fetchOffchainJsonMeta(uri);
          const it = items[idx]!;
          if (off.image) it.image = off.image;
          if (off.name && it.name === shortMint(it.mint)) it.name = off.name;
          if (off.collection && !it.collection) it.collection = off.collection;
        }),
      );
    }

    return NextResponse.json(
      { ok: true, items, unsupportedCount },
      { headers: noStore },
    );
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Failed to load wallet NFTs") },
      { status: 500, headers: noStore },
    );
  }
}
