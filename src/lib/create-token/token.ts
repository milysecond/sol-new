import { withDefaultSocials } from "@/lib/default-socials";
/**
 * /create token creator: input validation, supply math, Pump-style metadata
 * JSON and the single atomic SPL Token + Metaplex CreateMetadataAccountV3 tx.
 *
 * Pure (no env, no network) so it runs in tests and on the Worker alike.
 */
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  AuthorityType,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export const TOKEN_METADATA_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

export const NAME_MAX_BYTES = 32;
export const SYMBOL_MAX_BYTES = 10;
export const URI_MAX_BYTES = 200;
export const DESCRIPTION_MAX = 1000;
export const DEFAULT_SUPPLY = "1000000000";
export const DEFAULT_DECIMALS = 6;
const U64_MAX = (BigInt(1) << BigInt(64)) - BigInt(1);

const enc = new TextEncoder();
const byteLen = (s: string) => enc.encode(s).byteLength;

export type CreateTokenInput = {
  name: string;
  symbol: string;
  description: string;
  imageUrl: string;
  supply: string;
  decimals: number;
  website: string;
  twitter: string;
  telegram: string;
  discord: string;
  revokeMint: boolean;
  revokeFreeze: boolean;
  lockMetadata: boolean;
};

export type ValidationResult =
  | { ok: true; value: CreateTokenInput; rawAmount: bigint }
  | { ok: false; error: string };

/** "1,000,000" / "1 000 000" → "1000000"; null when not a positive integer. */
export function normalizeSupply(s: string): string | null {
  const t = String(s ?? "").replace(/[,\s_]/g, "");
  if (!/^\d{1,20}$/.test(t)) return null;
  const n = BigInt(t);
  if (n <= BigInt(0)) return null;
  return n.toString();
}

/** supply × 10^decimals as an exact u64, or null when it overflows. */
export function rawSupply(supply: string, decimals: number): bigint | null {
  const s = normalizeSupply(supply);
  if (s === null || !Number.isInteger(decimals) || decimals < 0 || decimals > 9) return null;
  let pow = BigInt(1);
  for (let i = 0; i < decimals; i++) pow *= BigInt(10);
  const raw = BigInt(s) * pow;
  return raw > U64_MAX ? null : raw;
}

/** Largest whole-token supply that fits in u64 for these decimals. */
export function maxSupply(decimals: number): bigint {
  let pow = BigInt(1);
  for (let i = 0; i < decimals; i++) pow *= BigInt(10);
  return U64_MAX / pow;
}

/** 1000000000 → "1,000,000,000" (exact, BigInt-safe). */
export function formatSupply(s: string): string {
  const t = normalizeSupply(s);
  if (t === null) return s;
  return t.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const CONTROL = /[\u0000-\u001f\u007f]/;

function cleanUrl(raw: string, kind: "website" | "twitter" | "telegram" | "discord"): string | null {
  let v = String(raw ?? "").trim();
  if (!v) return "";
  if (kind === "twitter" && /^@?[A-Za-z0-9_]{1,15}$/.test(v)) v = `https://x.com/${v.replace(/^@/, "")}`;
  if (kind === "telegram" && /^@[A-Za-z0-9_]{4,32}$/.test(v)) v = `https://t.me/${v.slice(1)}`;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  if (v.length > 200 || CONTROL.test(v)) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function validateCreateInput(body: Record<string, unknown>): ValidationResult {
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : "");
  const name = str("name").trim();
  const symbol = str("symbol").trim().toUpperCase();
  const description = str("description").trim();
  const imageUrl = str("imageUrl").trim();

  if (!name) return { ok: false, error: "Token name is required" };
  if (byteLen(name) > NAME_MAX_BYTES || CONTROL.test(name)) return { ok: false, error: `Name must be ${NAME_MAX_BYTES} characters or fewer` };
  if (!symbol) return { ok: false, error: "Ticker is required" };
  if (byteLen(symbol) > SYMBOL_MAX_BYTES || /\s/.test(symbol) || CONTROL.test(symbol)) {
    return { ok: false, error: `Ticker must be ${SYMBOL_MAX_BYTES} characters or fewer, no spaces` };
  }
  if (description.length > DESCRIPTION_MAX || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(description)) {
    return { ok: false, error: `Description must be ${DESCRIPTION_MAX} characters or fewer` };
  }

  const decimals = typeof body.decimals === "number" ? body.decimals : Number(body.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) return { ok: false, error: "Decimals must be 0–9" };
  const supply = normalizeSupply(String(body.supply ?? ""));
  if (supply === null) return { ok: false, error: "Supply must be a whole number above 0" };
  const rawAmount = rawSupply(supply, decimals);
  if (rawAmount === null) {
    return { ok: false, error: `Supply too large for ${decimals} decimals (max ${formatSupply(maxSupply(decimals).toString())})` };
  }

  const socials = {} as Record<"website" | "twitter" | "telegram" | "discord", string>;
  for (const k of ["website", "twitter", "telegram", "discord"] as const) {
    const v = cleanUrl(str(k), k);
    if (v === null) return { ok: false, error: `Invalid ${k === "twitter" ? "X" : k} link` };
    socials[k] = v;
  }

  return {
    ok: true,
    rawAmount,
    value: {
      name,
      symbol,
      description,
      imageUrl,
      supply,
      decimals,
      ...socials,
      revokeMint: body.revokeMint === true,
      // Default ON: only an explicit false keeps the freeze authority.
      revokeFreeze: body.revokeFreeze !== false,
      lockMetadata: body.lockMetadata === true,
    },
  };
}

/** Off-chain metadata JSON (pump.fun-compatible + Metaplex fungible standard). */
export function buildMetadataJson(v: CreateTokenInput, imageContentType = "image/png"): Record<string, unknown> {
  const extensions: Record<string, string> = {};
  // Empty website / X / Telegram fall back to sol.new's own links.
  const withDefaults = withDefaultSocials(v);
  for (const k of ["website", "twitter", "telegram", "discord"] as const) if (withDefaults[k]) extensions[k] = withDefaults[k];
  return {
    name: v.name,
    symbol: v.symbol,
    description: v.description,
    image: v.imageUrl,
    showName: true,
    createdOn: "https://sol.new",
    ...extensions,
    extensions,
    properties: {
      files: v.imageUrl ? [{ uri: v.imageUrl, type: imageContentType }] : [],
      category: "image",
    },
  };
}

function borshString(s: string): Uint8Array {
  const b = enc.encode(s);
  const out = new Uint8Array(4 + b.length);
  new DataView(out.buffer).setUint32(0, b.length, true);
  out.set(b, 4);
  return out;
}

/** Instruction data for Token Metadata CreateMetadataAccountV3 (discriminator 33). */
export function encodeCreateMetadataV3(args: { name: string; symbol: string; uri: string; isMutable: boolean }): Uint8Array {
  const parts = [
    Uint8Array.from([33]),
    borshString(args.name),
    borshString(args.symbol),
    borshString(args.uri),
    Uint8Array.from([0, 0]), // seller_fee_basis_points: 0
    Uint8Array.from([0]), // creators: None
    Uint8Array.from([0]), // collection: None
    Uint8Array.from([0]), // uses: None
    Uint8Array.from([args.isMutable ? 1 : 0]),
    Uint8Array.from([0]), // collection_details: None
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function metadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode("metadata"), TOKEN_METADATA_PROGRAM_ID.toBytes(), mint.toBytes()],
    TOKEN_METADATA_PROGRAM_ID,
  )[0];
}

export const CREATE_CU_LIMIT = 200_000;
export const CREATE_CU_PRICE_MICROLAMPORTS = 50_000; // 0.00001 SOL priority at the cap
export const CREATE_V1_PRIORITY_FEE_LAMPORTS = 10_000; // 0.00001 SOL total priority fee (SIMD-0385)
export const CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4 * 1024 * 1024; // 4 MiB (128 x 32 KiB pages)

/**
 * Every instruction for one atomic create. The dev wallet pays all rent and
 * fees; the user is mint authority, update authority and receives the supply.
 */
export function buildCreateTokenInstructions(opts: {
  payer: PublicKey;
  owner: PublicKey;
  mint: PublicKey;
  input: CreateTokenInput;
  rawAmount: bigint;
  metadataUri: string;
  mintRentLamports: number;
}): TransactionInstruction[] {
  const { payer, owner, mint, input } = opts;
  if (byteLen(opts.metadataUri) > URI_MAX_BYTES) throw new Error("Metadata URI too long");
  const ata = getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID);
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CREATE_CU_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CREATE_CU_PRICE_MICROLAMPORTS }),
    SystemProgram.createAccount({
      fromPubkey: payer,
      newAccountPubkey: mint,
      lamports: opts.mintRentLamports,
      space: MINT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMint2Instruction(mint, input.decimals, owner, input.revokeFreeze ? null : owner, TOKEN_PROGRAM_ID),
    new TransactionInstruction({
      programId: TOKEN_METADATA_PROGRAM_ID,
      keys: [
        { pubkey: metadataPda(mint), isSigner: false, isWritable: true },
        { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: owner, isSigner: true, isWritable: false }, // mint authority
        { pubkey: payer, isSigner: true, isWritable: true },
        { pubkey: owner, isSigner: true, isWritable: false }, // update authority
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      ],
      data: Buffer.from(
        encodeCreateMetadataV3({
          name: input.name,
          symbol: input.symbol,
          uri: opts.metadataUri,
          isMutable: !input.lockMetadata,
        }),
      ),
    }),
    createAssociatedTokenAccountInstruction(payer, ata, owner, mint, TOKEN_PROGRAM_ID),
    createMintToInstruction(mint, ata, owner, opts.rawAmount, [], TOKEN_PROGRAM_ID),
  ];
  if (input.revokeMint) {
    ixs.push(createSetAuthorityInstruction(mint, owner, AuthorityType.MintTokens, null, [], TOKEN_PROGRAM_ID));
  }
  return ixs;
}
