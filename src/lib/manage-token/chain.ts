/**
 * Server-side reads for /manage: SPL mint + Metaplex metadata + off-chain JSON.
 */
import type { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, unpackAccount, unpackMint } from "@solana/spl-token";
import { metadataPda } from "@/lib/create-token/token";
import { decodeMetadata, emptyBalance, formatRawAmount, tokenProgramFor, type HolderBalance, type TokenState } from "@/lib/manage-token/token";

export class NotAMintError extends Error {}

export async function loadTokenState(conn: Connection, mint: PublicKey): Promise<TokenState> {
  const mdPda = metadataPda(mint);
  const [mintInfo, mdInfo] = await conn.getMultipleAccountsInfo([mint, mdPda], "confirmed");
  if (!mintInfo) throw new NotAMintError("Token not found on mainnet");
  const programId = tokenProgramFor(mintInfo.owner.toBase58());
  if (!programId) throw new NotAMintError("That address isn't an SPL token mint");
  let m;
  try {
    m = unpackMint(mint, mintInfo, programId);
  } catch {
    throw new NotAMintError("That address isn't an SPL token mint");
  }
  let metadata = null;
  if (mdInfo && mdInfo.data.length > 0) {
    try {
      metadata = decodeMetadata(new Uint8Array(mdInfo.data));
      if (metadata.mint !== mint.toBase58()) metadata = null;
    } catch {
      metadata = null;
    }
  }
  return {
    mint: mint.toBase58(),
    programId: programId.toBase58(),
    decimals: m.decimals,
    supply: m.supply.toString(),
    mintAuthority: m.mintAuthority?.toBase58() ?? null,
    freezeAuthority: m.freezeAuthority?.toBase58() ?? null,
    metadata,
  };
}

export type OffchainMeta = {
  image: string;
  description: string;
  website: string;
  twitter: string;
  telegram: string;
  discord: string;
};

const MAX_JSON_BYTES = 64 * 1024;
const str = (v: unknown, max = 1000) => (typeof v === "string" ? v.slice(0, max) : "");

/** Resolve ipfs:// / ar:// to an https gateway; null for anything else non-https. */
export function httpsUri(uri: string): string | null {
  const u = (uri || "").trim();
  if (u.startsWith("ipfs://")) return `https://ipfs.io/ipfs/${u.slice(7).replace(/^ipfs\//, "")}`;
  if (u.startsWith("ar://")) return `https://arweave.net/${u.slice(5)}`;
  try {
    const p = new URL(u);
    if (p.protocol !== "https:") return null;
    // No IP literals / localhost (SSRF hygiene).
    if (/^(localhost|\d+\.\d+\.\d+\.\d+|\[.*\])$/i.test(p.hostname)) return null;
    return p.toString();
  } catch {
    return null;
  }
}

/** Fetch + normalise the off-chain JSON. Best effort: empty fields on failure. */
export async function loadOffchain(uri: string): Promise<OffchainMeta | null> {
  const url = httpsUri(uri);
  if (!url) return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" }, redirect: "follow" });
    if (!res.ok) {
      clearTimeout(t);
      return null;
    }
    const buf = await res.arrayBuffer();
    clearTimeout(t);
    if (buf.byteLength > MAX_JSON_BYTES) return null;
    const j = JSON.parse(new TextDecoder().decode(buf)) as Record<string, unknown>;
    const ext = (j.extensions && typeof j.extensions === "object" ? j.extensions : {}) as Record<string, unknown>;
    const pick = (k: string) => str(j[k], 200) || str(ext[k], 200);
    return {
      image: str(j.image, 500),
      description: str(j.description, 1000),
      website: pick("website"),
      twitter: pick("twitter"),
      telegram: pick("telegram"),
      discord: pick("discord"),
    };
  } catch {
    return null;
  }
}

/** The holder's associated token account balance for this mint (classic SPL or Token-2022). */
export async function loadHolderBalance(conn: Connection, mint: PublicKey, owner: PublicKey, programId: PublicKey, decimals: number): Promise<HolderBalance> {
  const ata = getAssociatedTokenAddressSync(mint, owner, false, programId);
  const info = await conn.getAccountInfo(ata, "confirmed");
  if (!info) return emptyBalance();
  try {
    const a = unpackAccount(ata, info, programId);
    if (!a.mint.equals(mint) || !a.owner.equals(owner)) return emptyBalance();
    return { account: ata.toBase58(), raw: a.amount.toString(), ui: formatRawAmount(a.amount, decimals), frozen: a.isFrozen };
  } catch {
    return emptyBalance();
  }
}
