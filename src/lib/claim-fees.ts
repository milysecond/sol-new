/**
 * claim.sol.new — shared constants and pure helpers for claiming sol.new's
 * Meteora DBC partner trading fees into the Squads v4 vault.
 * Safe to import from client and server. Nothing here signs or sends.
 */
import { PublicKey } from "@solana/web3.js";

export const CLAIM_MULTISIG = "5D11hk2mBtbuabhL6EGPsTyBe2kCqt56XSdhTbc4QjrZ";
export const CLAIM_VAULT = "Deqi6CBfo2FR2XVZXxSwmcjELy1JdbAXWDNFPzDAbtxW";
export const CLAIM_VAULT_INDEX = 0;
/** Old (v1) and current (v2) sol.new DBC partner configs; both use the vault as fee claimer. */
export const CLAIM_CONFIGS: { key: string; label: string }[] = [
  { key: "8G4yr6Q7wHvpRBGj1u9ZisY9Q95HNAxBQknaqUNanpvA", label: "v1" },
  { key: "7GtJJT6zAo3XP5uFLNWvGXnbMhUHizMTNbaWtavTU3FV", label: "v2" },
];
export const DBC_PROGRAM_ID = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

export const MAX_TX_BYTES = 1232;
export const MAX_POOLS_PER_PROPOSAL = 2;

export const PERM_INITIATE = 1;
export const PERM_VOTE = 2;
export const PERM_EXECUTE = 4;

export type ClaimPool = {
  pool: string;
  config: string;
  configLabel: string;
  baseMint: string;
  name: string;
  symbol: string;
  icon: string | null;
  /** Unclaimed partner quote fee in lamports (quote is wSOL). */
  partnerQuoteFee: string;
  partnerBaseFee: string;
  graduated: boolean;
};

export type ClaimMember = { key: string; mask: number };

export type ClaimProposal = {
  index: number;
  status: string;
  approved: string[];
  rejected: string[];
  cancelled: string[];
  kind: "vault" | "config" | "other";
  /** Vault tx whose inner instructions only touch DBC / token / ATA programs. */
  isClaim: boolean;
  instructionCount: number;
  stale: boolean;
  pools: string[];
};

export type ClaimOverview = {
  multisig: string;
  vault: string;
  vaultLamports: number;
  threshold: number;
  transactionIndex: number;
  staleTransactionIndex: number;
  members: ClaimMember[];
  pools: ClaimPool[];
  totalClaimableLamports: string;
  proposals: ClaimProposal[];
  updatedAt: number;
};

export function hasPerm(mask: number, bit: number): boolean {
  return (mask & bit) === bit;
}

export function memberOf(members: ClaimMember[], key: string | null | undefined): ClaimMember | null {
  if (!key) return null;
  return members.find((m) => m.key === key) ?? null;
}

type BnLike = { toString(): string };
export type PoolAccountLike = {
  config: PublicKey;
  baseMint: PublicKey;
  partnerQuoteFee: BnLike;
  partnerBaseFee: BnLike;
  isMigrated: number;
};

/** Normalise one decoded DBC virtual pool into a ClaimPool (names filled in later). */
export function parsePoolAccount(publicKey: PublicKey | string, account: PoolAccountLike, configLabel: string): ClaimPool {
  return {
    pool: typeof publicKey === "string" ? publicKey : publicKey.toBase58(),
    config: account.config.toBase58(),
    configLabel,
    baseMint: account.baseMint.toBase58(),
    name: "",
    symbol: "",
    icon: null,
    partnerQuoteFee: BigInt(account.partnerQuoteFee.toString()).toString(),
    partnerBaseFee: BigInt(account.partnerBaseFee.toString()).toString(),
    graduated: Number(account.isMigrated) === 1,
  };
}

/** Keep pools whose config is one of ours and whose config fee claimer is the vault. */
export function filterOwnedPools(
  pools: ClaimPool[],
  configs: { key: string; feeClaimer: string }[],
  vault: string = CLAIM_VAULT,
): ClaimPool[] {
  const owned = new Set(configs.filter((c) => c.feeClaimer === vault).map((c) => c.key));
  return pools.filter((p) => owned.has(p.config));
}

export function isClaimable(p: ClaimPool): boolean {
  return BigInt(p.partnerQuoteFee) > BigInt(0) || BigInt(p.partnerBaseFee) > BigInt(0);
}

export function totalClaimableLamports(pools: ClaimPool[]): bigint {
  return pools.reduce((s, p) => s + BigInt(p.partnerQuoteFee), BigInt(0));
}

export function sortPools(pools: ClaimPool[]): ClaimPool[] {
  return [...pools].sort((a, b) => {
    const d = BigInt(b.partnerQuoteFee) - BigInt(a.partnerQuoteFee);
    return d > BigInt(0) ? 1 : d < BigInt(0) ? -1 : a.pool.localeCompare(b.pool);
  });
}

/** Split items into chunks of at most `size`. */
export function chunk<T>(items: T[], size: number = MAX_POOLS_PER_PROPOSAL): T[][] {
  if (size < 1) throw new Error("chunk size must be >= 1");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function formatSol(lamports: bigint | string | number, digits = 4): string {
  const v = BigInt(lamports);
  const neg = v < BigInt(0);
  const abs = neg ? -v : v;
  const whole = abs / BigInt(1_000_000_000);
  const frac = (abs % BigInt(1_000_000_000)).toString().padStart(9, "0").slice(0, digits);
  return `${neg ? "-" : ""}${whole}${digits > 0 ? "." + frac : ""}`;
}

export function shortKey(k: string, n = 4): string {
  return k.length <= n * 2 + 1 ? k : `${k.slice(0, n)}…${k.slice(-n)}`;
}

export function isPendingStatus(status: string): boolean {
  return status === "Active" || status === "Approved" || status === "Draft";
}

/** Host check for the claim.sol.new subdomain (port ignored). */
export function isClaimHost(host: string | null | undefined): boolean {
  const h = (host || "").toLowerCase().split(":")[0];
  return h === "claim.sol.new";
}

/**
 * Map a claim.sol.new path to the internal route, or null when it should pass through
 * (Next assets, other API routes, metadata files).
 */
export function claimHostRewrite(pathname: string): string | null {
  const p = pathname || "/";
  if (p === "/" || p === "") return "/claim-fees";
  if (p === "/claim-fees" || p.startsWith("/claim-fees/")) return null;
  if (p === "/api/claim-fees" || p.startsWith("/api/claim-fees/")) return null;
  if (p.startsWith("/api/") || p.startsWith("/_next/")) return null;
  return null;
}
