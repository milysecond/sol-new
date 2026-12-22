/**
 * Helius DAS helpers (server-only). Uses paid mainnet RPC pool (and devnet RPC pool when requested).
 */

import { devnetRpcEndpoints, mainnetRpcEndpoints } from "./rpc-server";
import type { Network } from "./network";

export type DasAsset = {
  id: string;
  interface?: string;
  content?: {
    json_uri?: string;
    metadata?: {
      name?: string;
      symbol?: string;
      description?: string;
      token_standard?: string;
    };
    links?: { image?: string; external_url?: string };
    files?: { uri?: string; cdn_uri?: string; mime?: string }[];
  };
  grouping?: {
    group_key: string;
    group_value: string;
    collection_metadata?: {
      name?: string;
      symbol?: string;
      image?: string;
      description?: string;
    };
  }[];
  ownership?: {
    owner?: string;
    delegate?: string | null;
    frozen?: boolean;
    delegated?: boolean;
  };
  compression?: {
    eligible?: boolean;
    compressed?: boolean;
    data_hash?: string;
    creator_hash?: string;
    asset_hash?: string;
    tree?: string;
    seq?: number;
    leaf_id?: number;
  };
  token_info?: {
    balance?: number;
    decimals?: number;
    symbol?: string;
    token_program?: string;
  };
  creators?: { address: string; verified?: boolean; share?: number }[];
  burnt?: boolean;
};

export type DasAssetProof = {
  root: string;
  proof: string[];
  node_index: number;
  leaf: string;
  tree_id: string;
};

export type NftCard = {
  id: string;
  mint: string;
  name: string;
  symbol: string | null;
  description: string | null;
  image: string | null;
  collection: string | null;
  collectionAddress?: string | null;
  compressed: boolean;
  interface: string | null;
  tree?: string | null;
  leafId?: number | null;
  dataHash?: string | null;
  creatorHash?: string | null;
  owner?: string | null;
  delegate?: string | null;
  meUrl: string;
  tensorUrl: string;
  solscanUrl: string;
  /** SOL listing or floor estimate */
  priceSol?: number | null;
  priceSource?: "listing" | "floor" | null;
  listed?: boolean;
};

function assetImage(a: DasAsset): string | null {
  const links = a.content?.links?.image;
  if (links) return links;
  const file = a.content?.files?.[0];
  return file?.cdn_uri || file?.uri || null;
}

function collectionInfo(a: DasAsset): { name: string | null; address: string | null } {
  const g = a.grouping?.find((x) => x.group_key === "collection");
  if (!g) return { name: null, address: null };
  const address = g.group_value || null;
  const name = g.collection_metadata?.name?.trim() || address;
  return { name, address };
}

export function toNftCard(a: DasAsset): NftCard {
  const mint = a.id;
  const name = a.content?.metadata?.name?.trim() || mint.slice(0, 8) + "…";
  const col = collectionInfo(a);
  return {
    id: mint,
    mint,
    name,
    symbol: a.content?.metadata?.symbol || null,
    description: a.content?.metadata?.description || null,
    image: assetImage(a),
    collection: col.name,
    collectionAddress: col.address,
    compressed: Boolean(a.compression?.compressed),
    interface: a.interface || null,
    tree: a.compression?.tree || null,
    leafId: typeof a.compression?.leaf_id === "number" ? a.compression.leaf_id : null,
    dataHash: a.compression?.data_hash || null,
    creatorHash: a.compression?.creator_hash || null,
    owner: a.ownership?.owner || null,
    delegate: a.ownership?.delegate || null,
    meUrl: `https://magiceden.io/item-details/${mint}`,
    tensorUrl: `https://www.tensor.trade/item/${mint}`,
    solscanUrl: `/token/${mint}`,
  };
}

async function dasRpc<T>(method: string, params: unknown, network: Network = "mainnet"): Promise<T> {
  const endpoints = network === "devnet" ? devnetRpcEndpoints() : mainnetRpcEndpoints();
  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "sol-new", method, params }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        lastErr = new Error(`RPC HTTP ${res.status}`);
        continue;
      }
      const j = (await res.json()) as { result?: T; error?: { message: string } };
      if (j.error) {
        lastErr = new Error(j.error.message);
        continue;
      }
      return j.result as T;
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastErr || new Error("DAS RPC failed");
}

export async function getAsset(
  id: string,
  network: Network = "mainnet",
): Promise<DasAsset | null> {
  if (!id) return null;
  try {
    const result = await dasRpc<DasAsset | null>("getAsset", { id }, network);
    return result && typeof result === "object" && result.id ? result : null;
  } catch {
    return null;
  }
}

export async function getAssetProof(
  id: string,
  network: Network = "mainnet",
): Promise<DasAssetProof | null> {
  if (!id) return null;
  try {
    const result = await dasRpc<DasAssetProof | null>("getAssetProof", { id }, network);
    if (
      !result ||
      typeof result !== "object" ||
      !result.root ||
      !result.tree_id ||
      !Array.isArray(result.proof)
    ) {
      return null;
    }
    return result;
  } catch {
    return null;
  }
}

export async function getAssetBatch(
  ids: string[],
  network: Network = "mainnet",
): Promise<(DasAsset | null)[]> {
  if (!ids.length) return [];
  const result = await dasRpc<(DasAsset | null)[]>("getAssetBatch", { ids }, network);
  return Array.isArray(result) ? result : [];
}

export async function getAssetsByOwner(opts: {
  owner: string;
  page?: number;
  limit?: number;
  network?: Network;
}): Promise<{ items: NftCard[]; total: number; page: number; limit: number }> {
  const page = Math.max(1, opts.page || 1);
  const limit = Math.min(100, Math.max(1, opts.limit || 48));
  const network = opts.network ?? "mainnet";

  const result = await dasRpc<{
    total?: number;
    items?: DasAsset[];
  }>(
    "getAssetsByOwner",
    {
      ownerAddress: opts.owner,
      page,
      limit,
      sortBy: { sortBy: "created", sortDirection: "desc" },
      displayOptions: {
        showFungible: false,
        showNativeBalance: false,
        showCollectionMetadata: true,
        showUnverifiedCollections: true,
      },
    },
    network,
  );

  const raw = result?.items || [];
  // Drop burnt assets and pure fungibles if any slip through
  const nfts = raw.filter((a) => {
    if (a.burnt) return false;
    const iface = (a.interface || "").toLowerCase();
    if (iface.includes("fungible") && !iface.includes("nonfungible")) return false;
    return true;
  });

  return {
    items: nfts.map(toNftCard),
    total: result?.total ?? nfts.length,
    page,
    limit,
  };
}
