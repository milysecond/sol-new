import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import { getAssetsByOwner, type NftCard } from "@/lib/helius-das";
import { redactRpcError } from "@/lib/redact-error";
import {
  classifyGiftNftKind,
  findMetadataPda,
  parseMetaplexMetadataAccount,
  sanitizeNftImageUrl,
  type GiftNftItem,
} from "@/lib/nft-gift";
import type { Network } from "@/lib/network";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function shortMint(mint: string): string {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

async function fetchOffchainJsonMeta(
  uri: string,
): Promise<{ image: string | null; name?: string; collection?: string | null }> {
  const safeUri = sanitizeNftImageUrl(uri);
  if (!safeUri) return { image: null };
  try {
    const res = await fetch(safeUri, {
      signal: AbortSignal.timeout(3_500),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { image: null };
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

async function listOwnerTokenNftsViaRpc(
  connection: Connection,
  ownerPk: PublicKey,
): Promise<Map<string, { programId: string; isFrozen: boolean }>> {
  const map = new Map<string, { programId: string; isFrozen: boolean }>();
  const [spl, t22] = await Promise.all([
    connection
      .getParsedTokenAccountsByOwner(
        ownerPk,
        { programId: TOKEN_PROGRAM_ID },
        "confirmed",
      )
      .catch(() => ({ value: [] })),
    connection
      .getParsedTokenAccountsByOwner(
        ownerPk,
        { programId: TOKEN_2022_PROGRAM_ID },
        "confirmed",
      )
      .catch(() => ({ value: [] })),
  ]);

  for (const [programId, accounts] of [
    [TOKEN_PROGRAM_ID.toBase58(), spl.value],
    [TOKEN_2022_PROGRAM_ID.toBase58(), t22.value],
  ] as const) {
    for (const acc of accounts) {
      const info = (
        acc.account.data as {
          parsed?: {
            info?: {
              mint?: string;
              state?: string;
              tokenAmount?: { amount?: string; decimals?: number };
            };
          };
        }
      )?.parsed?.info;
      if (!info?.mint || !info.tokenAmount) continue;
      if (info.tokenAmount.decimals === 0 && info.tokenAmount.amount === "1") {
        map.set(info.mint, {
          programId,
          isFrozen: info.state === "frozen",
        });
      }
    }
  }
  return map;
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

  try {
    const connection = new Connection(rpcUrlFor(network), "confirmed");
    const rpcNftMap = await listOwnerTokenNftsViaRpc(connection, ownerPk);

    // Enrich with Helius DAS on mainnet for fast artwork, collection, and unsupported counts
    const dasByMint = new Map<string, NftCard>();
    let unsupportedCount = 0;

    if (network === "mainnet") {
      try {
        const das = await getAssetsByOwner({ owner, page: 1, limit: 100 });
        for (const card of das.items) {
          const iface = (card.interface || "").toLowerCase();
          if (card.compressed || iface.includes("core")) {
            unsupportedCount++;
            continue;
          }
          dasByMint.set(card.mint, card);
        }
      } catch (e) {
        console.warn("[api/gift/nfts] DAS enrich fallback to RPC:", e);
      }
    }

    const mintList = Array.from(rpcNftMap.keys()).slice(0, 60);
    if (mintList.length === 0) {
      return NextResponse.json(
        { ok: true, items: [], unsupportedCount },
        { headers: noStore },
      );
    }

    // Batch-fetch Metaplex Metadata PDAs for accurate pNFT + ruleSet detection
    const metadataPdas = mintList.map((m) => findMetadataPda(new PublicKey(m)));
    const metaAccounts = await connection
      .getMultipleAccountsInfo(metadataPdas, "confirmed")
      .catch(() => metadataPdas.map(() => null));

    const items: GiftNftItem[] = [];
    const needOffchainFetch: Array<{ idx: number; uri: string }> = [];

    for (let i = 0; i < mintList.length; i++) {
      const mint = mintList[i]!;
      const rpcInfo = rpcNftMap.get(mint)!;
      const dasCard = dasByMint.get(mint);
      const rawMeta = metaAccounts[i]?.data;
      const parsedMeta = rawMeta ? parseMetaplexMetadataAccount(rawMeta) : null;

      const dasIsPnft =
        (dasCard?.interface || "").toLowerCase() === "programmablenft";
      const isPnft = Boolean(parsedMeta?.isPnft || dasIsPnft);
      const ruleSet = parsedMeta?.ruleSet ?? null;
      const kind = classifyGiftNftKind({
        isPnft,
        programId: rpcInfo.programId,
      });

      const name =
        dasCard?.name?.trim() ||
        parsedMeta?.name?.trim() ||
        shortMint(mint);
      const symbol =
        dasCard?.symbol?.trim() ||
        parsedMeta?.symbol?.trim() ||
        (isPnft ? "pNFT" : "NFT");
      const image = sanitizeNftImageUrl(dasCard?.image);
      const collection = dasCard?.collection ?? null;

      items.push({
        mint,
        name,
        symbol,
        image,
        collection,
        programId: rpcInfo.programId,
        kind,
        isPnft,
        ruleSet,
      });

      if (!image && parsedMeta?.uri && needOffchainFetch.length < 16) {
        needOffchainFetch.push({ idx: items.length - 1, uri: parsedMeta.uri });
      }
    }

    // Fetch off-chain JSON images for NFTs missing DAS artwork (e.g. devnet or DAS fallback)
    if (needOffchainFetch.length > 0) {
      await Promise.all(
        needOffchainFetch.map(async ({ idx, uri }) => {
          const off = await fetchOffchainJsonMeta(uri);
          if (off.image) items[idx]!.image = off.image;
          if (off.name && items[idx]!.name === shortMint(items[idx]!.mint)) {
            items[idx]!.name = off.name;
          }
          if (off.collection && !items[idx]!.collection) {
            items[idx]!.collection = off.collection;
          }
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
