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

export const METAPLEX_CORE_PROGRAM_ID = new PublicKey(
  "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d",
);

export const METAPLEX_BUBBLEGUM_PROGRAM_ID = new PublicKey(
  "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY",
);

export const SPL_NOOP_PROGRAM_ID = new PublicKey(
  "noopb9bkMVfRPU8AsbpTUg8AQkHtKwMYZiFUjNRtMmV",
);

export const SPL_ACCOUNT_COMPRESSION_PROGRAM_ID = new PublicKey(
  "cmtDvXumGCrqC1Age74AVPhSRVXJMd8PJS91L8KbNCK",
);

/** Anchor discriminator for Bubblegum `transfer` = sha256("global:transfer")[0..8]. */
export const BUBBLEGUM_TRANSFER_DISCRIMINATOR = Uint8Array.from([
  163, 52, 200, 231, 140, 3, 69, 186,
]);

/** Metaplex Core `TransferV1` single-byte discriminator. */
export const CORE_TRANSFER_V1_DISCRIMINATOR = 14;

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

/**
 * SOL float deposited into the ephemeral gift wallet for a Metaplex Core gift.
 * Core transfers create no ATAs or TokenRecords; covers claim/reclaim network
 * fees + priority fee headroom, with leftover SOL swept back on claim/reclaim.
 */
export const CORE_GIFT_FUND_LAMPORTS = 500_000;

/**
 * SOL float deposited into the ephemeral gift wallet for a Bubblegum cNFT gift.
 * cNFT transfers create no accounts; covers claim/reclaim network fees + priority
 * fee headroom, with leftover SOL swept back on claim/reclaim.
 */
export const CNFT_GIFT_FUND_LAMPORTS = 500_000;

export type GiftNftKind = "spl" | "token-2022" | "pnft" | "core" | "cnft";

export interface GiftNftItem {
  mint: string;
  name: string;
  symbol: string;
  image: string | null;
  collection: string | null;
  collectionAddress?: string | null;
  programId: string;
  kind: GiftNftKind;
  isPnft: boolean;
  ruleSet: string | null;
  tree?: string | null;
  leafId?: number | null;
}

export interface ParsedCoreAsset {
  owner: string;
  updateAuthorityType: "none" | "address" | "collection";
  updateAuthority: string | null;
  collectionAddress: string | null;
  name: string;
  uri: string;
}

export interface CnftTransferProof {
  assetId: string;
  merkleTree: string;
  root: string;
  dataHash: string;
  creatorHash: string;
  nonce: number;
  index: number;
  leafOwner: string;
  leafDelegate?: string | null;
  proof: string[];
  canopyDepth?: number;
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
  isCore?: boolean;
  isCnft?: boolean;
}): GiftNftKind {
  if (opts.isCore || opts.programId === METAPLEX_CORE_PROGRAM_ID.toBase58()) {
    return "core";
  }
  if (opts.isCnft || opts.programId === METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()) {
    return "cnft";
  }
  if (opts.isPnft) return "pnft";
  if (opts.programId === TOKEN_2022_PROGRAM_ID.toBase58()) return "token-2022";
  return "spl";
}

/** Short display badge label for a giftable NFT kind. */
export function nftKindBadgeLabel(kind: GiftNftKind): string {
  if (kind === "core") return "Core";
  if (kind === "cnft") return "cNFT";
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
  kind?: GiftNftKind;
}): number {
  if (opts.isNativeSol) return 5_000;
  if (opts.kind === "core") return CORE_GIFT_FUND_LAMPORTS;
  if (opts.kind === "cnft") return CNFT_GIFT_FUND_LAMPORTS;
  if (opts.isPnft || opts.kind === "pnft") return PNFT_GIFT_FUND_LAMPORTS;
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
  collectionAddress?: string | null;
  compressed?: boolean;
  interface?: string | null;
  tree?: string | null;
  leafId?: number | null;
  dataHash?: string | null;
  creatorHash?: string | null;
  owner?: string | null;
  delegate?: string | null;
}

/** True for Metaplex Core assets returned by DAS. */
export function isCoreDasAsset(a: {
  compressed?: boolean;
  interface?: string | null;
}): boolean {
  if (a.compressed) return false;
  const iface = (a.interface || "").toLowerCase();
  return iface === "mplcoreasset" || iface.includes("core");
}

/** True for compressed NFTs (Bubblegum cNFTs) returned by DAS. */
export function isCnftDasAsset(a: {
  compressed?: boolean;
  interface?: string | null;
}): boolean {
  return Boolean(a.compressed);
}

/**
 * True for DAS assets that cannot be gifted.
 * Metaplex Core and Bubblegum cNFTs are now supported!
 */
export function isUnsupportedDasAsset(a: {
  compressed?: boolean;
  interface?: string | null;
}): boolean {
  if (isCoreDasAsset(a) || isCnftDasAsset(a)) return false;
  const iface = (a.interface || "").toLowerCase();
  // Pure fungibles are handled in the Tokens tab, not NFTs.
  if (iface.includes("fungible") && !iface.includes("nonfungible")) return false;
  return false;
}

/**
 * Union RPC-detected NFT mints with Helius DAS NFTs, separating Metaplex Core
 * assets and compressed NFTs (cNFTs) from SPL / Token-2022 / pNFT mints so
 * callers don't waste SPL mint-account lookups on Core/cNFT IDs.
 */
export function unionRpcAndDasGiftNfts<T extends { programId: string; isFrozen: boolean }>(
  rpcMap: Map<string, T>,
  dasItems: DasGiftCandidate[],
): {
  mints: string[];
  dasByMint: Map<string, DasGiftCandidate>;
  dasOnly: Set<string>;
  coreAssets: DasGiftCandidate[];
  cnftAssets: DasGiftCandidate[];
  unsupportedCount: number;
} {
  const dasByMint = new Map<string, DasGiftCandidate>();
  const coreAssets: DasGiftCandidate[] = [];
  const cnftAssets: DasGiftCandidate[] = [];
  const seenNonSpl = new Set<string>();
  let unsupportedCount = 0;

  for (const a of dasItems) {
    if (!a?.mint) continue;
    if (isUnsupportedDasAsset(a)) {
      unsupportedCount++;
      continue;
    }
    if (isCoreDasAsset(a)) {
      if (!seenNonSpl.has(a.mint)) {
        seenNonSpl.add(a.mint);
        coreAssets.push(a);
      }
      continue;
    }
    if (isCnftDasAsset(a)) {
      if (!seenNonSpl.has(a.mint)) {
        seenNonSpl.add(a.mint);
        cnftAssets.push(a);
      }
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
  return { mints, dasByMint, dasOnly, coreAssets, cnftAssets, unsupportedCount };
}

// ---------------------------------------------------------------------------
// Metaplex Core (CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d)
// ---------------------------------------------------------------------------

/**
 * Parse an on-chain Metaplex Core `AssetV1` account.
 * Layout (Borsh):
 * - key: u8 (1 = AssetV1)
 * - owner: Pubkey (32 bytes)
 * - updateAuthority: enum { 0: None, 1: Address(Pubkey), 2: Collection(Pubkey) }
 * - name: Borsh String (u32 LE len + UTF-8)
 * - uri: Borsh String (u32 LE len + UTF-8)
 */
export function parseCoreAssetAccount(data: Uint8Array): ParsedCoreAsset | null {
  try {
    const buf = Buffer.from(data);
    if (buf.length < 34) return null;
    if (buf[0] !== 1) return null; // Key::AssetV1 === 1
    const owner = new PublicKey(buf.subarray(1, 33)).toBase58();
    const uaTag = buf[33];
    let offset = 34;
    let updateAuthorityType: "none" | "address" | "collection" = "none";
    let updateAuthority: string | null = null;
    let collectionAddress: string | null = null;

    if (uaTag === 0) {
      updateAuthorityType = "none";
    } else if (uaTag === 1 || uaTag === 2) {
      if (offset + 32 > buf.length) return null;
      const pk = new PublicKey(buf.subarray(offset, offset + 32)).toBase58();
      offset += 32;
      updateAuthority = pk;
      if (uaTag === 1) {
        updateAuthorityType = "address";
      } else {
        updateAuthorityType = "collection";
        collectionAddress = pk;
      }
    } else {
      return null;
    }

    const readStr = (): string => {
      if (offset + 4 > buf.length) return "";
      const len = buf.readUInt32LE(offset);
      offset += 4;
      if (len > 2048 || offset + len > buf.length) return "";
      const s = buf.subarray(offset, offset + len).toString("utf8").replace(/\0+$/g, "").trim();
      offset += len;
      return s;
    };

    const name = readStr();
    const uri = readStr();

    return {
      owner,
      updateAuthorityType,
      updateAuthority,
      collectionAddress,
      name,
      uri,
    };
  } catch {
    return null;
  }
}

/**
 * Fetch and parse an on-chain Metaplex Core AssetV1 account.
 * Returns null if the account does not exist or is not owned by Metaplex Core.
 */
export async function inspectCoreAsset(
  connection: Connection,
  asset: PublicKey,
): Promise<ParsedCoreAsset | null> {
  try {
    const info = await connection.getAccountInfo(asset, "confirmed");
    if (!info?.data || !info.owner.equals(METAPLEX_CORE_PROGRAM_ID)) {
      return null;
    }
    return parseCoreAssetAccount(info.data);
  } catch {
    return null;
  }
}

/**
 * Build a Metaplex Core `TransferV1` instruction.
 * Verified against @metaplex-foundation/mpl-core generated transferV1.ts:
 * - Data (2 bytes): [14, 0] (discriminator = 14, compressionProof = Option::None)
 * - 7 accounts in exact order:
 *   0. asset (writable)
 *   1. collection (readonly; METAPLEX_CORE_PROGRAM_ID placeholder when not in a collection)
 *   2. payer (writable, signer)
 *   3. authority (readonly, signer)
 *   4. newOwner (readonly)
 *   5. systemProgram (readonly)
 *   6. logWrapper (readonly; METAPLEX_CORE_PROGRAM_ID placeholder when omitted)
 */
export function buildCoreTransferV1Instruction(params: {
  asset: PublicKey;
  collection?: PublicKey | null;
  payer: PublicKey;
  authority?: PublicKey;
  newOwner: PublicKey;
  logWrapper?: PublicKey | null;
}): TransactionInstruction {
  const authority = params.authority ?? params.payer;
  const collection = params.collection ?? METAPLEX_CORE_PROGRAM_ID;
  const logWrapper = params.logWrapper ?? METAPLEX_CORE_PROGRAM_ID;
  const data = Buffer.from([CORE_TRANSFER_V1_DISCRIMINATOR, 0]);

  return new TransactionInstruction({
    programId: METAPLEX_CORE_PROGRAM_ID,
    keys: [
      { pubkey: params.asset, isSigner: false, isWritable: true },
      { pubkey: collection, isSigner: false, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: params.newOwner, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: logWrapper, isSigner: false, isWritable: false },
    ],
    data,
  });
}

// ---------------------------------------------------------------------------
// Metaplex Bubblegum cNFTs (BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY)
// ---------------------------------------------------------------------------

/** Derive the Bubblegum treeAuthority (treeConfig) PDA for a Merkle tree. */
export function findBubblegumTreeConfigPda(merkleTree: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [merkleTree.toBuffer()],
    METAPLEX_BUBBLEGUM_PROGRAM_ID,
  )[0];
}

/**
 * Compute the canopy depth stored on an SPL Account Compression
 * ConcurrentMerkleTree account from its raw bytes.
 * Layout:
 * - byte 0: discriminator (1 = ConcurrentMerkleTree)
 * - byte 1: header version (0 = V1)
 * - bytes 2..6: maxBufferSize (u32 LE)
 * - bytes 6..10: maxDepth (u32 LE)
 * - bytes 10..56: authority (32) + creationSlot (8) + padding (6)
 * - treeSize = 24 + (maxBufferSize + 1) * (32 * maxDepth + 40)
 * - canopyBytes = data.length - 56 - treeSize = 32 * ((1 << (canopyDepth + 1)) - 2)
 */
export function parseMerkleTreeCanopyDepth(data: Uint8Array): number {
  try {
    const buf = Buffer.from(data);
    if (buf.length < 56) return 0;
    if (buf[0] !== 1 || buf[1] !== 0) return 0;
    const maxBufferSize = buf.readUInt32LE(2);
    const maxDepth = buf.readUInt32LE(6);
    if (maxDepth === 0 || maxDepth > 32 || maxBufferSize === 0 || maxBufferSize > 4096) {
      return 0;
    }
    const headerSize = 56;
    const treeSize = 24 + (maxBufferSize + 1) * (32 * maxDepth + 40);
    const canopyBytes = buf.length - headerSize - treeSize;
    if (canopyBytes < 64) return 0;
    const canopyNodes = Math.floor(canopyBytes / 32);
    const depth = Math.floor(Math.log2(canopyNodes + 2)) - 1;
    return Math.max(0, Math.min(maxDepth, depth));
  } catch {
    return 0;
  }
}

/** Truncate a cNFT Merkle proof by stripping nodes already stored in the tree canopy. */
export function truncateProofByCanopy(proof: string[], canopyDepth: number): string[] {
  if (!canopyDepth || canopyDepth <= 0) return proof.slice();
  const keep = Math.max(0, proof.length - canopyDepth);
  return proof.slice(0, keep);
}

/**
 * Build a Metaplex Bubblegum `transfer` instruction for a compressed NFT (cNFT).
 * Verified against @metaplex-foundation/mpl-bubblegum generated transfer.js:
 * - Data (116 bytes):
 *   - discriminator: [163, 52, 200, 231, 140, 3, 69, 186] (8 bytes)
 *   - root: [u8; 32]
 *   - dataHash: [u8; 32]
 *   - creatorHash: [u8; 32]
 *   - nonce: u64 LE (8 bytes)
 *   - index: u32 LE (4 bytes)
 * - 8 fixed accounts + canopy-truncated proof remainingAccounts (readonly, non-signer):
 *   0. treeConfig / treeAuthority PDA (readonly)
 *   1. leafOwner (readonly, signer unless delegateIsSigner)
 *   2. leafDelegate (readonly, signer if delegate === owner or delegateIsSigner)
 *   3. newLeafOwner (readonly)
 *   4. merkleTree (writable)
 *   5. logWrapper (SPL Noop, readonly)
 *   6. compressionProgram (SPL Account Compression, readonly)
 *   7. systemProgram (readonly)
 *   8+. ...proofNodes (readonly, non-signer)
 */
export function buildCnftTransferInstruction(params: {
  merkleTree: PublicKey;
  leafOwner: PublicKey;
  leafDelegate?: PublicKey | null;
  newLeafOwner: PublicKey;
  root: string | Uint8Array;
  dataHash: string | Uint8Array;
  creatorHash: string | Uint8Array;
  nonce: number | bigint;
  index: number;
  proof: string[];
  canopyDepth?: number;
  delegateIsSigner?: boolean;
}): TransactionInstruction {
  const treeConfig = findBubblegumTreeConfigPda(params.merkleTree);
  const leafDelegate = params.leafDelegate ?? params.leafOwner;
  const sameOwnerAndDelegate = leafDelegate.equals(params.leafOwner);
  const ownerSigner = !params.delegateIsSigner;
  const delegateSigner = Boolean(params.delegateIsSigner) || sameOwnerAndDelegate;

  const to32 = (v: string | Uint8Array, label: string): Uint8Array => {
    const bytes = typeof v === "string" ? new PublicKey(v).toBytes() : v;
    if (bytes.length !== 32) {
      throw new Error(`Invalid ${label}: expected 32 bytes, got ${bytes.length}`);
    }
    return bytes;
  };

  const rootBytes = to32(params.root, "root");
  const dataHashBytes = to32(params.dataHash, "dataHash");
  const creatorHashBytes = to32(params.creatorHash, "creatorHash");

  const data = Buffer.alloc(116);
  data.set(BUBBLEGUM_TRANSFER_DISCRIMINATOR, 0);
  data.set(rootBytes, 8);
  data.set(dataHashBytes, 40);
  data.set(creatorHashBytes, 72);
  data.writeBigUInt64LE(BigInt(params.nonce), 104);
  data.writeUInt32LE(params.index >>> 0, 112);

  const trimmedProof = truncateProofByCanopy(params.proof, params.canopyDepth ?? 0);

  return new TransactionInstruction({
    programId: METAPLEX_BUBBLEGUM_PROGRAM_ID,
    keys: [
      { pubkey: treeConfig, isSigner: false, isWritable: false },
      { pubkey: params.leafOwner, isSigner: ownerSigner, isWritable: false },
      { pubkey: leafDelegate, isSigner: delegateSigner, isWritable: false },
      { pubkey: params.newLeafOwner, isSigner: false, isWritable: false },
      { pubkey: params.merkleTree, isSigner: false, isWritable: true },
      { pubkey: SPL_NOOP_PROGRAM_ID, isSigner: false, isWritable: false },
      {
        pubkey: SPL_ACCOUNT_COMPRESSION_PROGRAM_ID,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...trimmedProof.map((node) => ({
        pubkey: new PublicKey(node),
        isSigner: false,
        isWritable: false,
      })),
    ],
    data,
  });
}
