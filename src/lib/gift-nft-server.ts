/**
 * Server-only helpers for /api/gift/nfts and /api/gift/nft-meta.
 *
 * Why this exists: the primary mainnet RPC (rpcUrlFor) can be rate-limited or
 * blocked, and the old gift NFT listing swallowed those errors into an empty
 * list. These helpers fail over across the whole RPC pool (plus the public
 * Solana endpoints as a last resort) and use raw JSON-RPC so a failed endpoint
 * is detected instead of silently treated as "no NFTs".
 */
import { Connection } from "@solana/web3.js";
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
