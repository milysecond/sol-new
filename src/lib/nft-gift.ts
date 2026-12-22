/**
 * Standard SPL NFT, Token-2022 NFT, and Metaplex pNFT (Programmable NFT)
 * detection, metadata parsing, and Metaplex transferV1 instruction builder
 * for sol.new gift links and X (@handle) gifts.
 *
 * Pure @solana/web3.js + @solana/spl-token — zero Umi runtime overhead.
 */
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export const METAPLEX_TOKEN_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
);

export const METAPLEX_AUTH_RULES_PROGRAM_ID = new PublicKey(
  "auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg",
);

export const SYSVAR_INSTRUCTIONS_PUBKEY = new PublicKey(
  "Sysvar1nstructions1111111111111111111111111",
);

/** Metaplex TokenStandard enum values for Programmable NFTs. */
export const TOKEN_STANDARD_PROGRAMMABLE_NON_FUNGIBLE = 4;
export const TOKEN_STANDARD_PROGRAMMABLE_NON_FUNGIBLE_EDITION = 5;

/**
 * SOL float deposited into the ephemeral gift wallet for a pNFT gift.
 * Covers destination ATA (~0.00204 SOL) + destination TokenRecord (~0.00145 SOL)
 * + claim/reclaim transaction fees + headroom; leftover SOL is swept back on
 * claim or reclaim.
 */
export const PNFT_GIFT_FUND_LAMPORTS = 16_000_000;

/**
 * Lamports kept on the gift wallet during a pNFT sweep so transferV1 can pay
 * for creating the destination ATA and destination TokenRecord via CPI without
 * causing a subsequent SystemProgram.transfer sweep to fail with InsufficientFunds.
 */
export const PNFT_SWEEP_RENT_RESERVE_LAMPORTS = 3_600_000;

/** Standard SPL / Token-2022 gift SOL float (matches SPL_GIFT_FUND_LAMPORTS). */
export const SPL_NFT_GIFT_FUND_LAMPORTS = 2_100_000;

export type GiftNftKind = "spl" | "token-2022" | "pnft";

export interface GiftNftItem {
  mint: string;
  name: string;
  symbol: string;
  image: string | null;
  collection: string | null;
  programId: string;
  kind: GiftNftKind;
  isPnft: boolean;
  ruleSet: string | null;
}

export interface ParsedMetaplexMetadata {
  name: string;
  symbol: string;
  uri: string;
  tokenStandard: number | null;
  collectionMint: string | null;
  ruleSet: string | null;
  isPnft: boolean;
}

/** True when a token holding has NFT shape: decimals === 0 and raw amount === 1. */
export function isNftTokenHolding(holding: {
  decimals: number;
  amount: bigint | string | number;
}): boolean {
  if (holding.decimals !== 0) return false;
  try {
    return BigInt(holding.amount) === BigInt(1);
  } catch {
    return false;
  }
}

/** Derive the Metaplex Token Metadata PDA for a mint. */
export function findMetadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("metadata", "utf8"),
      METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBuffer(),
      mint.toBuffer(),
    ],
    METAPLEX_TOKEN_METADATA_PROGRAM_ID,
  )[0];
}

/** Derive the Metaplex Master Edition PDA for a mint. */
export function findMasterEditionPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("metadata", "utf8"),
      METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBuffer(),
      mint.toBuffer(),
      Buffer.from("edition", "utf8"),
    ],
    METAPLEX_TOKEN_METADATA_PROGRAM_ID,
  )[0];
}

/** Derive the Metaplex pNFT Token Record PDA for a (mint, tokenAccount) pair. */
export function findTokenRecordPda(
  mint: PublicKey,
  tokenAccount: PublicKey,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("metadata", "utf8"),
      METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBuffer(),
      mint.toBuffer(),
      Buffer.from("token_record", "utf8"),
      tokenAccount.toBuffer(),
    ],
    METAPLEX_TOKEN_METADATA_PROGRAM_ID,
  )[0];
}

/**
 * Sanitize an NFT artwork URL for safe rendering in <img> tags.
 * Normalizes ipfs:// and ar:// gateways; rejects non-http(s) schemes like javascript: or data:.
 */
export function sanitizeNftImageUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("ipfs://")) {
    const cidPath = trimmed.slice("ipfs://".length).replace(/^ipfs\//i, "");
    return cidPath ? `https://ipfs.io/ipfs/${cidPath}` : null;
  }
  if (trimmed.startsWith("ar://")) {
    const txId = trimmed.slice("ar://".length);
    return txId ? `https://arweave.net/${txId}` : null;
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === "https:" || u.protocol === "http:") {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parse a Metaplex Token Metadata v1 account buffer (key === 4) without Umi.
 * Extracts name, symbol, uri, tokenStandard, collectionMint, and programmableConfig.ruleSet.
 */
export function parseMetaplexMetadataAccount(
  data: Uint8Array,
): ParsedMetaplexMetadata | null {
  if (!data || data.length < 100) return null;
  // Key.MetadataV1 === 4
  if (data[0] !== 4) return null;

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let off = 1;

  const ensure = (n: number): boolean => off + n <= data.length;
  const readBorshString = (): string | null => {
    if (!ensure(4)) return null;
    const len = view.getUint32(off, true);
    off += 4;
    if (len > 1024 || !ensure(len)) return null;
    const raw = decoder.decode(data.subarray(off, off + len));
    off += len;
    return raw.replace(/\0+$/g, "").trim();
  };

  // updateAuthority (32) + mint (32)
  if (!ensure(64)) return null;
  off += 64;

  const name = readBorshString();
  const symbol = readBorshString();
  const uri = readBorshString();
  if (name === null || symbol === null || uri === null) return null;

  // sellerFeeBasisPoints (u16)
  if (!ensure(2)) return null;
  off += 2;

  // creators: Option<Vec<Creator>> (Creator = 32 + 1 + 1 = 34 bytes)
  if (!ensure(1)) return null;
  const hasCreators = data[off++] === 1;
  if (hasCreators) {
    if (!ensure(4)) return null;
    const count = view.getUint32(off, true);
    off += 4;
    if (count > 100 || !ensure(count * 34)) return null;
    off += count * 34;
  }

  // primarySaleHappened (bool) + isMutable (bool)
  if (!ensure(2)) return null;
  off += 2;

  // editionNonce: Option<u8>
  if (ensure(1)) {
    const hasNonce = data[off++] === 1;
    if (hasNonce) {
      if (!ensure(1)) return null;
      off += 1;
    }
  }

  // tokenStandard: Option<u8>
  let tokenStandard: number | null = null;
  if (ensure(1)) {
    const hasStd = data[off++] === 1;
    if (hasStd && ensure(1)) {
      tokenStandard = data[off++];
    }
  }

  // collection: Option<{ verified: bool, key: Pubkey }>
  let collectionMint: string | null = null;
  if (ensure(1)) {
    const hasCol = data[off++] === 1;
    if (hasCol && ensure(33)) {
      off += 1; // verified
      collectionMint = new PublicKey(data.subarray(off, off + 32)).toBase58();
      off += 32;
    }
  }

  // uses: Option<{ useMethod: u8, remaining: u64, total: u64 }> = 17 bytes
  if (ensure(1)) {
    const hasUses = data[off++] === 1;
    if (hasUses && ensure(17)) {
      off += 17;
    }
  }

  // collectionDetails: Option<enum { V1 { size: u64 } | V2 { padding: [u8; 8] } }> = 1 + 8 bytes
  if (ensure(1)) {
    const hasDetails = data[off++] === 1;
    if (hasDetails && ensure(9)) {
      off += 9;
    }
  }

  // programmableConfig: Option<enum { V1 { ruleSet: Option<Pubkey> } }>
  let ruleSet: string | null = null;
  if (ensure(1)) {
    const hasProg = data[off++] === 1;
    if (hasProg && ensure(2)) {
      const variant = data[off++]; // 0 = V1
      if (variant === 0) {
        const hasRuleSet = data[off++] === 1;
        if (hasRuleSet && ensure(32)) {
          ruleSet = new PublicKey(data.subarray(off, off + 32)).toBase58();
          off += 32;
        }
      }
    }
  }

  const isPnft =
    tokenStandard === TOKEN_STANDARD_PROGRAMMABLE_NON_FUNGIBLE ||
    tokenStandard === TOKEN_STANDARD_PROGRAMMABLE_NON_FUNGIBLE_EDITION;

  return {
    name,
    symbol,
    uri,
    tokenStandard,
    collectionMint,
    ruleSet,
    isPnft,
  };
}

/**
 * Fetch and parse the on-chain Metaplex Metadata account for a mint.
 * Returns null if the mint has no Metaplex metadata account (e.g. plain Token-2022 NFT).
 */
export async function inspectMintPnftMeta(
  connection: Connection,
  mint: PublicKey,
): Promise<ParsedMetaplexMetadata | null> {
  try {
    const pda = findMetadataPda(mint);
    const info = await connection.getAccountInfo(pda, "confirmed");
    if (!info?.data) return null;
    return parseMetaplexMetadataAccount(info.data);
  } catch {
    return null;
  }
}

/** Classify a giftable NFT's standard kind. */
export function classifyGiftNftKind(opts: {
  isPnft: boolean;
  programId: string;
}): GiftNftKind {
  if (opts.isPnft) return "pnft";
  if (opts.programId === TOKEN_2022_PROGRAM_ID.toBase58()) return "token-2022";
  return "spl";
}

/** Short display badge label for a giftable NFT kind. */
export function nftKindBadgeLabel(kind: GiftNftKind): string {
  if (kind === "pnft") return "pNFT";
  if (kind === "token-2022") return "Token-2022";
  return "NFT";
}

/**
 * Build a Metaplex Token Metadata `transferV1` instruction for a pNFT (amount = 1).
 * Matches @metaplex-foundation/mpl-token-metadata's generated transferV1 layout
 * byte-for-byte:
 * - Data (11 bytes): [49, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]
 * - 17 accounts in exact kinobi order (optional auth rules slots fall back to
 *   METAPLEX_TOKEN_METADATA_PROGRAM_ID when no ruleSet is set).
 */
export function buildPnftTransferV1Instruction(params: {
  mint: PublicKey;
  sourceOwner: PublicKey;
  destinationOwner: PublicKey;
  authority?: PublicKey;
  payer: PublicKey;
  tokenProgramId?: PublicKey;
  ruleSet?: PublicKey | null;
  sourceToken?: PublicKey;
  destinationToken?: PublicKey;
}): TransactionInstruction {
  const tokenProgram = params.tokenProgramId ?? TOKEN_PROGRAM_ID;
  const authority = params.authority ?? params.sourceOwner;
  const sourceToken =
    params.sourceToken ??
    getAssociatedTokenAddressSync(
      params.mint,
      params.sourceOwner,
      false,
      tokenProgram,
    );
  const destinationToken =
    params.destinationToken ??
    getAssociatedTokenAddressSync(
      params.mint,
      params.destinationOwner,
      false,
      tokenProgram,
    );

  const metadata = findMetadataPda(params.mint);
  const edition = findMasterEditionPda(params.mint);
  const tokenRecord = findTokenRecordPda(params.mint, sourceToken);
  const destinationTokenRecord = findTokenRecordPda(
    params.mint,
    destinationToken,
  );

  const hasRuleSet = Boolean(params.ruleSet);
  const authRulesProgram = hasRuleSet
    ? METAPLEX_AUTH_RULES_PROGRAM_ID
    : METAPLEX_TOKEN_METADATA_PROGRAM_ID;
  const authRules = params.ruleSet ?? METAPLEX_TOKEN_METADATA_PROGRAM_ID;

  // TransferV1InstructionData:
  // discriminator (u8 = 49) | transferV1Discriminator (u8 = 0) |
  // amount (u64 LE = 1) | authorizationData (Option::None = 0)
  const data = Buffer.alloc(11);
  data[0] = 49;
  data[1] = 0;
  data.writeBigUInt64LE(BigInt(1), 2);
  data[10] = 0;

  return new TransactionInstruction({
    programId: METAPLEX_TOKEN_METADATA_PROGRAM_ID,
    keys: [
      { pubkey: sourceToken, isSigner: false, isWritable: true },
      { pubkey: params.sourceOwner, isSigner: false, isWritable: false },
      { pubkey: destinationToken, isSigner: false, isWritable: true },
      { pubkey: params.destinationOwner, isSigner: false, isWritable: false },
      { pubkey: params.mint, isSigner: false, isWritable: false },
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: edition, isSigner: false, isWritable: false },
      { pubkey: tokenRecord, isSigner: false, isWritable: true },
      { pubkey: destinationTokenRecord, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: authRulesProgram, isSigner: false, isWritable: false },
      { pubkey: authRules, isSigner: false, isWritable: false },
    ],
    data,
  });
}

/**
 * Compute the SOL float (in lamports) needed on the ephemeral gift wallet
 * when funding a gift.
 */
export function giftFundLamportsForAsset(opts: {
  isNativeSol?: boolean;
  isPnft?: boolean;
}): number {
  if (opts.isNativeSol) return 5_000;
  if (opts.isPnft) return PNFT_GIFT_FUND_LAMPORTS;
  return SPL_NFT_GIFT_FUND_LAMPORTS;
}

export interface Token2022EmbeddedMetadata {
  name: string;
  symbol: string;
  uri: string;
}

/**
 * Extract the Token-2022 `tokenMetadata` extension (name, symbol, uri) from a
 * jsonParsed mint `extensions` array. Used for Token-2022 NFTs (e.g. Meteora
 * Position NFTs) that have no Metaplex Metadata PDA.
 */
export function parseToken2022EmbeddedMetadata(
  extensions: unknown,
): Token2022EmbeddedMetadata | null {
  if (!Array.isArray(extensions)) return null;
  for (const ext of extensions) {
    if (!ext || typeof ext !== "object") continue;
    const e = ext as { extension?: unknown; state?: unknown };
    if (e.extension !== "tokenMetadata" || !e.state || typeof e.state !== "object") {
      continue;
    }
    const s = e.state as { name?: unknown; symbol?: unknown; uri?: unknown };
    const str = (v: unknown) =>
      typeof v === "string" ? v.replace(/\0+$/g, "").trim() : "";
    const name = str(s.name);
    const symbol = str(s.symbol);
    const uri = str(s.uri);
    if (!name && !symbol && !uri) return null;
    return { name, symbol, uri };
  }
  return null;
}

/** True when a URL path looks like a direct image (png/jpg/gif/webp/svg/avif). */
export function looksLikeImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const p = new URL(url).pathname.toLowerCase();
    return /\.(png|jpe?g|gif|webp|svg|avif)$/.test(p);
  } catch {
    return false;
  }
}

export interface DasGiftCandidate {
  mint: string;
  name?: string | null;
  symbol?: string | null;
  image?: string | null;
  collection?: string | null;
  compressed?: boolean;
  interface?: string | null;
}

/** True for DAS assets that cannot be gifted yet (compressed cNFTs, Metaplex Core). */
export function isUnsupportedDasAsset(a: {
  compressed?: boolean;
  interface?: string | null;
}): boolean {
  const iface = (a.interface || "").toLowerCase();
  return Boolean(a.compressed) || iface.includes("core");
}

/**
 * Union RPC-detected NFT mints with Helius DAS NFTs the RPC listing missed
 * (e.g. when RPC token-account listing failed). DAS-only mints get an empty
 * programId, which callers resolve from the mint account owner.
 * Also returns the unsupported (compressed / Core) count.
 */
export function unionRpcAndDasGiftNfts<T extends { programId: string; isFrozen: boolean }>(
  rpcMap: Map<string, T>,
  dasItems: DasGiftCandidate[],
): {
  mints: string[];
  dasByMint: Map<string, DasGiftCandidate>;
  dasOnly: Set<string>;
  unsupportedCount: number;
} {
  const dasByMint = new Map<string, DasGiftCandidate>();
  let unsupportedCount = 0;
  for (const a of dasItems) {
    if (!a?.mint) continue;
    if (isUnsupportedDasAsset(a)) {
      unsupportedCount++;
      continue;
    }
    const iface = (a.interface || "").toLowerCase();
    if (iface.includes("fungible") && !iface.includes("nonfungible")) continue;
    dasByMint.set(a.mint, a);
  }
  const mints = Array.from(rpcMap.keys());
  const dasOnly = new Set<string>();
  for (const mint of dasByMint.keys()) {
    if (!rpcMap.has(mint)) {
      mints.push(mint);
      dasOnly.add(mint);
    }
  }
  return { mints, dasByMint, dasOnly, unsupportedCount };
}
