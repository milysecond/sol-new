/**
 * Server-only helpers for /api/gift/nfts and /api/gift/nft-meta.
 *
 * Why this exists: the primary mainnet RPC (rpcUrlFor) can be rate-limited or
 * blocked, and the old gift NFT listing swallowed those errors into an empty
 * list. These helpers fail over across the whole RPC pool (plus the public
 * Solana endpoints as a last resort) and use raw JSON-RPC so a failed endpoint
 * is detected instead of silently treated as "no NFTs".
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { getAsset, getAssetProof, getAssetsByOwner, toNftCard } from "@/lib/helius-das";
import {
  METAPLEX_BUBBLEGUM_PROGRAM_ID,
  METAPLEX_CORE_PROGRAM_ID,
  inspectCoreAsset,
  isCnftDasAsset,
  isCoreDasAsset,
  parseMerkleTreeCanopyDepth,
  sanitizeNftImageUrl,
  type CnftTransferProof,
} from "@/lib/nft-gift";
import { devnetRpcEndpoints, mainnetRpcEndpoints } from "@/lib/rpc-server";
import type { Network } from "@/lib/network";

export const PUBLIC_MAINNET_RPC = "https://api.mainnet-beta.solana.com";
export const PUBLIC_DEVNET_RPC = "https://api.devnet.solana.com";

/** Ordered RPC endpoints for gift NFT lookups, with public last-resort fallbacks. */
export function giftNftRpcEndpoints(network: Network): string[] {
  const base =
    network === "devnet" ? devnetRpcEndpoints() : mainnetRpcEndpoints();
  const pub = network === "devnet" ? PUBLIC_DEVNET_RPC : PUBLIC_MAINNET_RPC;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const u of [...base, pub]) {
    const k = u.replace(/\/+$/, "").toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(u);
  }
  return out;
}

export class GiftNftRpcError extends Error {}

/**
 * JSON-RPC call with failover. Throws GiftNftRpcError only if every endpoint
 * failed. JSON-RPC errors (method blocked, rate limited, etc.) fail over too.
 */
export async function giftNftRpcCall<T = unknown>(
  network: Network,
  method: string,
  params: unknown[],
  opts?: { timeoutMs?: number; endpoints?: string[] },
): Promise<{ result: T; endpoint: string }> {
  const endpoints = opts?.endpoints ?? giftNftRpcEndpoints(network);
  const timeoutMs = opts?.timeoutMs ?? 8_000;
  const errors: string[] = [];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "gift-nft", method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        errors.push("HTTP " + res.status);
        continue;
      }
      const j = (await res.json()) as {
        result?: T;
        error?: { message?: string; code?: number };
      };
      if (j.error || j.result === undefined) {
        errors.push(j.error?.message || "empty result");
        continue;
      }
      return { result: j.result, endpoint: url };
    } catch (e) {
      errors.push(e instanceof Error ? e.name : "fetch failed");
    }
  }
  throw new GiftNftRpcError(
    "All RPC endpoints failed for " + method + " (" + errors.join("; ") + ")",
  );
}

/** Connection pinned to the first RPC endpoint that answers a cheap getSlot. */
export async function giftNftConnection(network: Network): Promise<Connection> {
  try {
    const { endpoint } = await giftNftRpcCall<number>(
      network,
      "getSlot",
      [{ commitment: "confirmed" }],
      { timeoutMs: 5_000 },
    );
    return new Connection(endpoint, {
      commitment: "confirmed",
      disableRetryOnRateLimit: true,
    });
  } catch {
    const eps = giftNftRpcEndpoints(network);
    return new Connection(eps[eps.length - 1]!, "confirmed");
  }
}

export interface OwnerTokenNftHolding {
  programId: string;
  isFrozen: boolean;
}

type ParsedTokenAccountsResult = {
  value?: Array<{
    account?: {
      data?: {
        parsed?: {
          info?: {
            mint?: string;
            state?: string;
            tokenAmount?: { amount?: string; decimals?: number };
          };
        };
      };
    };
  }>;
};

export function collectNftHoldings(
  map: Map<string, OwnerTokenNftHolding>,
  programId: string,
  result: ParsedTokenAccountsResult | null | undefined,
): void {
  for (const acc of result?.value ?? []) {
    const info = acc?.account?.data?.parsed?.info;
    if (!info?.mint || !info.tokenAmount) continue;
    if (info.tokenAmount.decimals === 0 && info.tokenAmount.amount === "1") {
      map.set(info.mint, { programId, isFrozen: info.state === "frozen" });
    }
  }
}

export const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SPL_TOKEN_2022_PROGRAM =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/**
 * List NFT-shaped token holdings (decimals 0, amount 1) for both the SPL Token
 * and Token-2022 programs, failing over across RPC endpoints per program.
 * rpcOk is false when at least one program could not be listed anywhere.
 */
export async function listOwnerTokenNftsWithFallback(
  network: Network,
  owner: string,
  opts?: { endpoints?: string[] },
): Promise<{ map: Map<string, OwnerTokenNftHolding>; rpcOk: boolean }> {
  const map = new Map<string, OwnerTokenNftHolding>();
  const programs = [SPL_TOKEN_PROGRAM, SPL_TOKEN_2022_PROGRAM];
  const results = await Promise.all(
    programs.map(async (programId) => {
      try {
        const { result } = await giftNftRpcCall<ParsedTokenAccountsResult>(
          network,
          "getTokenAccountsByOwner",
          [
            owner,
            { programId },
            { encoding: "jsonParsed", commitment: "confirmed" },
          ],
          { endpoints: opts?.endpoints },
        );
        return { programId, result };
      } catch {
        return { programId, result: null };
      }
    }),
  );
  let rpcOk = true;
  for (const r of results) {
    if (!r.result) {
      rpcOk = false;
      continue;
    }
    collectNftHoldings(map, r.programId, r.result);
  }
  return { map, rpcOk };
}

export type ParsedMintAccount = {
  owner: string;
  decimals: number | null;
  extensions: unknown[] | null;
};

/** Fetch mint accounts (owner program, decimals, Token-2022 extensions) with failover. */
export async function fetchParsedMints(
  network: Network,
  mints: string[],
  opts?: { endpoints?: string[] },
): Promise<Map<string, ParsedMintAccount>> {
  const out = new Map<string, ParsedMintAccount>();
  if (mints.length === 0) return out;
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100);
    try {
      const { result } = await giftNftRpcCall<{
        value?: Array<{
          owner?: string;
          data?: {
            parsed?: {
              info?: { decimals?: number; extensions?: unknown[] };
            };
          };
        } | null>;
      }>(
        network,
        "getMultipleAccounts",
        [chunk, { encoding: "jsonParsed", commitment: "confirmed" }],
        { endpoints: opts?.endpoints },
      );
      (result?.value ?? []).forEach((acc, idx) => {
        if (!acc?.owner) return;
        const info = acc.data?.parsed?.info;
        out.set(chunk[idx]!, {
          owner: acc.owner,
          decimals: typeof info?.decimals === "number" ? info.decimals : null,
          extensions: Array.isArray(info?.extensions) ? info!.extensions! : null,
        });
      });
    } catch {
      /* leave missing; callers fall back to other metadata sources */
    }
  }
  return out;
}

/** Fetch raw account data (base64) for several addresses with failover. */
export async function fetchRawAccounts(
  network: Network,
  addresses: string[],
  opts?: { endpoints?: string[] },
): Promise<Array<Uint8Array | null>> {
  if (addresses.length === 0) return [];
  const out: Array<Uint8Array | null> = addresses.map(() => null);
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100);
    try {
      const { result } = await giftNftRpcCall<{
        value?: Array<{ data?: [string, string] | unknown } | null>;
      }>(
        network,
        "getMultipleAccounts",
        [chunk, { encoding: "base64", commitment: "confirmed" }],
        { endpoints: opts?.endpoints },
      );
      (result?.value ?? []).forEach((acc, idx) => {
        const d = acc?.data;
        if (Array.isArray(d) && typeof d[0] === "string") {
          out[i + idx] = Uint8Array.from(Buffer.from(d[0], "base64"));
        }
      });
    } catch {
      /* leave nulls */
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Metaplex Core & Bubblegum cNFT server-side resolution & proof helpers
// ---------------------------------------------------------------------------

/**
 * Fetch a fresh Bubblegum cNFT transfer proof (DAS getAsset + getAssetProof +
 * on-chain Merkle tree canopyDepth). Always call this fresh right before
 * building a fund, claim, or refund transaction because the Merkle root changes
 * after every transfer.
 */
export async function fetchCnftTransferProofServer(
  connection: Connection,
  network: Network,
  assetId: string,
): Promise<CnftTransferProof | null> {
  const [asset, proofRes] = await Promise.all([
    getAsset(assetId, network),
    getAssetProof(assetId, network),
  ]);
  if (!asset || !proofRes) return null;
  if (!asset.compression?.compressed) return null;

  const merkleTree = proofRes.tree_id || asset.compression.tree;
  const dataHash = asset.compression.data_hash;
  const creatorHash = asset.compression.creator_hash;
  const leafId = asset.compression.leaf_id;
  const leafOwner = asset.ownership?.owner;

  if (
    !merkleTree ||
    !dataHash ||
    !creatorHash ||
    typeof leafId !== "number" ||
    !leafOwner ||
    !proofRes.root ||
    !Array.isArray(proofRes.proof)
  ) {
    return null;
  }

  let canopyDepth = 0;
  try {
    const info = await connection.getAccountInfo(
      new PublicKey(merkleTree),
      "confirmed",
    );
    if (info?.data) {
      canopyDepth = parseMerkleTreeCanopyDepth(info.data);
    }
  } catch {
    try {
      const [raw] = await fetchRawAccounts(network, [merkleTree]);
      if (raw) canopyDepth = parseMerkleTreeCanopyDepth(raw);
    } catch {
      /* canopyDepth defaults to 0 */
    }
  }

  return {
    assetId,
    merkleTree,
    root: proofRes.root,
    dataHash,
    creatorHash,
    nonce: leafId,
    index: leafId,
    leafOwner,
    leafDelegate: asset.ownership?.delegate ?? null,
    proof: proofRes.proof,
    canopyDepth,
  };
}

export interface ResolvedCoreAsset {
  asset: string;
  owner: string;
  collectionAddress: string | null;
  collection: string | null;
  name: string;
  symbol: string;
  uri: string;
  image: string | null;
}

/**
 * Resolve a Metaplex Core asset on-chain (works on both mainnet and devnet),
 * enriched with Helius DAS artwork & collection name when available.
 */
export async function resolveCoreAssetServer(
  connection: Connection,
  network: Network,
  assetId: string,
): Promise<ResolvedCoreAsset | null> {
  let assetPk: PublicKey;
  try {
    assetPk = new PublicKey(assetId);
  } catch {
    return null;
  }

  const [onChain, das] = await Promise.all([
    inspectCoreAsset(connection, assetPk),
    getAsset(assetId, network),
  ]);

  if (onChain) {
    const card = das ? toNftCard(das) : null;
    return {
      asset: assetPk.toBase58(),
      owner: onChain.owner,
      collectionAddress: onChain.collectionAddress ?? card?.collectionAddress ?? null,
      collection: card?.collection ?? onChain.collectionAddress ?? null,
      name: card?.name || onChain.name || assetId.slice(0, 4) + "…" + assetId.slice(-4),
      symbol: card?.symbol || "CORE",
      uri: onChain.uri,
      image: sanitizeNftImageUrl(card?.image),
    };
  }

  if (das && isCoreDasAsset({ compressed: das.compression?.compressed, interface: das.interface })) {
    const card = toNftCard(das);
    if (!card.owner) return null;
    return {
      asset: assetPk.toBase58(),
      owner: card.owner,
      collectionAddress: card.collectionAddress ?? null,
      collection: card.collection ?? card.collectionAddress ?? null,
      name: card.name,
      symbol: card.symbol || "CORE",
      uri: das.content?.json_uri || "",
      image: sanitizeNftImageUrl(card.image),
    };
  }

  return null;
}

export interface EscrowCoreAsset {
  asset: string;
  collectionAddress: string | null;
}

/**
 * Inspect an escrow / gift wallet for Metaplex Core assets and Bubblegum cNFTs.
 * Checks any expected gift asset directly first, then queries DAS getAssetsByOwner
 * to discover any additional Core/cNFT assets held by the escrow. Always fetches
 * fresh cNFT Merkle proofs right before building a sweep transaction.
 */
export async function inspectEscrowCoreAndCnftAssets(
  connection: Connection,
  network: Network,
  escrowPubkey: PublicKey,
  hint?: { mint?: string | null; programId?: string | null },
): Promise<{
  coreAssets: EscrowCoreAsset[];
  cnftAssets: CnftTransferProof[];
}> {
  const ownerStr = escrowPubkey.toBase58();
  const coreMap = new Map<string, EscrowCoreAsset>();
  const cnftIds = new Set<string>();

  if (hint?.mint) {
    if (hint.programId === METAPLEX_CORE_PROGRAM_ID.toBase58()) {
      const core = await resolveCoreAssetServer(connection, network, hint.mint);
      if (core && core.owner === ownerStr) {
        coreMap.set(core.asset, {
          asset: core.asset,
          collectionAddress: core.collectionAddress,
        });
      }
    } else if (hint.programId === METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()) {
      cnftIds.add(hint.mint);
    }
  }

  // Also check DAS getAssetsByOwner so unexpected or hintless Core/cNFTs are discovered
  try {
    const das = await getAssetsByOwner({
      owner: ownerStr,
      network,
      page: 1,
      limit: 20,
    });
    for (const item of das.items) {
      if (isCoreDasAsset(item)) {
        if (!coreMap.has(item.mint)) {
          // Verify on-chain collectionAddress if needed
          let collectionAddress = item.collectionAddress ?? null;
          if (!collectionAddress) {
            const onChain = await inspectCoreAsset(connection, new PublicKey(item.mint));
            if (onChain) {
              if (onChain.owner !== ownerStr) continue;
              collectionAddress = onChain.collectionAddress;
            }
          }
          coreMap.set(item.mint, { asset: item.mint, collectionAddress });
        }
      } else if (isCnftDasAsset(item)) {
        cnftIds.add(item.mint);
      }
    }
  } catch {
    /* DAS optional fallback; hint check above still covers Core on devnet */
  }

  const cnftAssets: CnftTransferProof[] = [];
  if (cnftIds.size > 0) {
    const proofs = await Promise.all(
      Array.from(cnftIds).map((id) =>
        fetchCnftTransferProofServer(connection, network, id),
      ),
    );
    for (const p of proofs) {
      if (p && p.leafOwner === ownerStr) {
        cnftAssets.push(p);
      }
    }
  }

  return {
    coreAssets: Array.from(coreMap.values()),
    cnftAssets,
  };
}
