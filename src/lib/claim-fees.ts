/**
 * claim.sol.new — shared constants and pure helpers for claiming sol.new's
 * Meteora DBC partner trading fees into the Squads v4 vault.
 * Safe to import from client and server. Nothing here signs or sends.
 */
import { PublicKey } from "@solana/web3.js";

export const CLAIM_MULTISIG = "5D11hk2mBtbuabhL6EGPsTyBe2kCqt56XSdhTbc4QjrZ";
export const CLAIM_VAULT = "Deqi6CBfo2FR2XVZXxSwmcjELy1JdbAXWDNFPzDAbtxW";
export const CLAIM_VAULT_INDEX = 0;
/** All sol.new DBC partner configs (v1, v2 legacy + v3 active); all use the vault as fee claimer. */
export const CLAIM_CONFIGS: { key: string; label: string }[] = [
  { key: "8G4yr6Q7wHvpRBGj1u9ZisY9Q95HNAxBQknaqUNanpvA", label: "v1" },
  { key: "7GtJJT6zAo3XP5uFLNWvGXnbMhUHizMTNbaWtavTU3FV", label: "v2" },
  { key: "7p11CRFdqEWodJxkG9AJguy9fFPpoWYpcnL1jRG2Qpoz", label: "v3" },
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

/** Squads Protocol v4 program (multisig accounts are owned by it; vaults are PDAs). */
export const SQUADS_V4_PROGRAM = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";

export type ClaimPool = {
  pool: string;
  /** "partner" = DBC partner trading fee (vault is the config fee claimer); "creator" = creator trading fee. */
  feeKind?: "partner" | "creator";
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

/** How a user-supplied Squads address was understood. */
export type ClaimSquadInfo = {
  /** Address as entered. */
  input: string;
  /** "multisig": input is a Squads v4 multisig account; "vault": input is a vault (or other) address. */
  kind: "multisig" | "vault";
  /** Resolved Squads multisig, or null when only a vault address is known. */
  multisig: string | null;
  vault: string;
  vaultIndex: number;
  /** True when the input was a multisig PDA and the vault was derived from it. */
  resolvedFromMultisig: boolean;
  /** True when this is sol.new's own fee multisig (default behaviour). */
  isDefault: boolean;
};

export type ClaimOverview = {
  /** Null when a vault address was given and its multisig could not be found. */
  multisig: string | null;
  squad?: ClaimSquadInfo | null;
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

export type BnLike = { toString(): string };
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

const BASE58_ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** True for a syntactically valid base58 Solana public key. */
export function isSolanaAddress(value: unknown): value is string {
  if (typeof value !== "string" || !BASE58_ADDR_RE.test(value)) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

export class SquadAddressError extends Error {}

/**
 * Normalise an optional Squads address from a query string or request body.
 * Empty / missing => null (default sol.new multisig). Invalid => SquadAddressError.
 */
export function parseSquadAddress(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new SquadAddressError("Squads address must be text.");
  const v = value.trim();
  if (!v) return null;
  if (!isSolanaAddress(v)) throw new SquadAddressError("That isn't a valid Solana address. Paste a Squads multisig or vault address.");
  return v;
}

/** Squads v4 vault PDA: seeds ["multisig", multisigPda, "vault", u8(index)]. */
export function squadVaultPda(multisigPda: string, index = 0): string {
  const [pda] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("multisig"),
      new PublicKey(multisigPda).toBuffer(),
      Buffer.from("vault"),
      Uint8Array.from([index]),
    ],
    new PublicKey(SQUADS_V4_PROGRAM),
  );
  return pda.toBase58();
}

/** Stable row id: partner rows keep the pool address, creator rows get a suffix. */
export function poolRowId(p: ClaimPool): string {
  return p.feeKind === "creator" ? `${p.pool}:creator` : p.pool;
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


/** Add thousands separators to the whole-number part of a formatted amount. */
export function withThousands(formatted: string): string {
  const neg = formatted.startsWith("-");
  const body = neg ? formatted.slice(1) : formatted;
  const [whole, frac] = body.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${grouped}${frac !== undefined ? "." + frac : ""}`;
}

/** SOL amount with thousands separators once the whole part is >= 1,000. */
export function formatSolGrouped(lamports: bigint | string | number, digits = 4): string {
  return withThousands(formatSol(lamports, digits));
}

export class ClaimSelectionError extends Error {}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isAddress(value: unknown): value is string {
  if (typeof value !== "string" || !BASE58_RE.test(value)) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function parseAddressList(value: unknown, label: string): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) throw new ClaimSelectionError(`${label} must be a list of addresses`);
  if (value.length > 200) throw new ClaimSelectionError(`Too many ${label} selected`);
  const out: string[] = [];
  for (const item of value) {
    const v = typeof item === "string" ? item.trim() : item;
    // Row ids: "<pool>:creator" / "<pool>:partner" pick one fee kind of a pool.
    const rowBase = label === "pools" && typeof v === "string" ? v.replace(/:(creator|partner)$/, "") : v;
    if (!isAddress(rowBase)) throw new ClaimSelectionError(`Invalid ${label === "pools" ? "pool" : "mint"} address`);
    const key = v as string;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

export type ClaimSelection = {
  /** True when the caller passed a pools and/or mints filter. */
  filtered: boolean;
  pools: string[];
  mints: string[];
};

/**
 * Validate an optional per-token claim filter from the request body.
 * Neither field present => claim every claimable pool (backward compatible).
 */
export function parseClaimSelection(input: { pools?: unknown; mints?: unknown } | null | undefined): ClaimSelection {
  const pools = parseAddressList(input?.pools, "pools");
  const mints = parseAddressList(input?.mints, "mints");
  return { filtered: pools !== null || mints !== null, pools: pools ?? [], mints: mints ?? [] };
}

/**
 * Whether a pool row is named by the selected pool ids.
 * A plain pool address is the partner row id, so it matches that pool's partner row
 * (and legacy rows without a fee kind). Creator rows are named "<pool>:creator".
 * "<pool>:partner" also names the partner row.
 */
function poolSelectionMatches(p: ClaimPool, poolSet: Set<string>): boolean {
  const kind = p.feeKind ?? "partner";
  if (kind === "partner" && poolSet.has(p.pool)) return true;
  return poolSet.has(`${p.pool}:${kind}`);
}

/**
 * Apply a validated selection to the known pools.
 * A pool matches when its pool address is in `pools` or its base mint is in `mints`.
 * Returns only pools that currently have claimable fees.
 */
export function applyClaimSelection(pools: ClaimPool[], selection: ClaimSelection): ClaimPool[] {
  if (!selection.filtered) return pools.filter(isClaimable);
  if (selection.pools.length === 0 && selection.mints.length === 0) {
    throw new ClaimSelectionError("Select at least one token to claim.");
  }
  const poolSet = new Set(selection.pools);
  const mintSet = new Set(selection.mints);
  return pools.filter((p) => (poolSelectionMatches(p, poolSet) || mintSet.has(p.baseMint)) && isClaimable(p));
}

/** Case-insensitive match on token name, symbol, mint or pool address. */
export function poolMatchesQuery(p: ClaimPool, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [p.name, p.symbol, p.baseMint, p.pool].some((v) => (v || "").toLowerCase().includes(q));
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
