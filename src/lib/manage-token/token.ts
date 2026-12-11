/**
 * /manage token editor: Metaplex metadata decode, UpdateMetadataAccountV2
 * encoding, mint-more amount math, authority checks and the server-built
 * instructions for each action.
 *
 * Pure (no env, no network) so it runs in tests and on the Worker alike.
 */
import { parseSolanaAddress } from "../solana-address";
import { ComputeBudgetProgram, PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  AuthorityType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { NAME_MAX_BYTES, SYMBOL_MAX_BYTES, TOKEN_METADATA_PROGRAM_ID, URI_MAX_BYTES } from "@/lib/create-token/token";

export const U64_MAX = (BigInt(1) << BigInt(64)) - BigInt(1);
export const MANAGE_CU_LIMIT = 100_000;
export const MANAGE_CU_PRICE_MICROLAMPORTS = 50_000; // 0.000005 SOL priority at the cap

export type ManageAction = "update" | "mint" | "revokeMint" | "revokeFreeze" | "lock" | "burn";
export const MANAGE_ACTIONS: readonly ManageAction[] = ["update", "mint", "revokeMint", "revokeFreeze", "lock", "burn"];

const enc = new TextEncoder();
const dec = new TextDecoder();
const byteLen = (s: string) => enc.encode(s).byteLength;

/* ------------------------------------------------------------------ */
/* Metaplex Metadata account decode                                   */
/* ------------------------------------------------------------------ */

export type Creator = { address: string; verified: boolean; share: number };
export type Collection = { verified: boolean; key: string };
export type Uses = { useMethod: number; remaining: bigint; total: bigint };

export type MetadataAccount = {
  updateAuthority: string;
  mint: string;
  name: string;
  symbol: string;
  uri: string;
  sellerFeeBasisPoints: number;
  creators: Creator[] | null;
  primarySaleHappened: boolean;
  isMutable: boolean;
  collection: Collection | null;
  uses: Uses | null;
};

class Reader {
  o = 0;
  constructor(private b: Uint8Array) {}
  private need(n: number) {
    if (this.o + n > this.b.length) throw new Error("Metadata account truncated");
  }
  u8(): number {
    this.need(1);
    return this.b[this.o++]!;
  }
  bool(): boolean {
    return this.u8() !== 0;
  }
  u16(): number {
    this.need(2);
    const v = this.b[this.o]! | (this.b[this.o + 1]! << 8);
    this.o += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.o, 4).getUint32(0, true);
    this.o += 4;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.o, 8).getBigUint64(0, true);
    this.o += 8;
    return v;
  }
  pubkey(): string {
    this.need(32);
    const k = new PublicKey(this.b.subarray(this.o, this.o + 32)).toBase58();
    this.o += 32;
    return k;
  }
  string(): string {
    const n = this.u32();
    this.need(n);
    const s = dec.decode(this.b.subarray(this.o, this.o + n));
    this.o += n;
    // Metaplex pads name/symbol/uri with NULs.
    return s.replace(/\u0000+$/g, "");
  }
  option<T>(f: () => T): T | null {
    return this.u8() === 1 ? f() : null;
  }
}

/** Decode a Token Metadata `MetadataV1` account (fields up to `uses`). */
export function decodeMetadata(data: Uint8Array): MetadataAccount {
  const r = new Reader(data);
  if (r.u8() !== 4) throw new Error("Not a Metadata account");
  const updateAuthority = r.pubkey();
  const mint = r.pubkey();
  const name = r.string();
  const symbol = r.string();
  const uri = r.string();
  const sellerFeeBasisPoints = r.u16();
  const creators = r.option(() => {
    const n = r.u32();
    if (n > 5) throw new Error("Bad creators");
    const out: Creator[] = [];
    for (let i = 0; i < n; i++) out.push({ address: r.pubkey(), verified: r.bool(), share: r.u8() });
    return out;
  });
  const primarySaleHappened = r.bool();
  const isMutable = r.bool();
  // Older accounts may end here; everything after is optional.
  let collection: Collection | null = null;
  let uses: Uses | null = null;
  try {
    r.option(() => r.u8()); // edition_nonce
    r.option(() => r.u8()); // token_standard
    collection = r.option(() => ({ verified: r.bool(), key: r.pubkey() }));
    uses = r.option(() => ({ useMethod: r.u8(), remaining: r.u64(), total: r.u64() }));
  } catch {
    /* legacy layout */
  }
  return { updateAuthority, mint, name, symbol, uri, sellerFeeBasisPoints, creators, primarySaleHappened, isMutable, collection, uses };
}

/* ------------------------------------------------------------------ */
/* UpdateMetadataAccountV2 (discriminator 15)                          */
/* ------------------------------------------------------------------ */

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function borshString(s: string): Uint8Array {
  const b = enc.encode(s);
  const out = new Uint8Array(4 + b.length);
  new DataView(out.buffer).setUint32(0, b.length, true);
  out.set(b, 4);
  return out;
}
const u8 = (n: number) => Uint8Array.from([n]);
const u16le = (n: number) => Uint8Array.from([n & 0xff, (n >> 8) & 0xff]);
function u32le(n: number) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}
function u64le(n: bigint) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}
const pk = (s: string) => new PublicKey(s).toBytes();

export type DataV2 = {
  name: string;
  symbol: string;
  uri: string;
  sellerFeeBasisPoints: number;
  creators: Creator[] | null;
  collection: Collection | null;
  uses: Uses | null;
};

export function encodeUpdateMetadataV2(args: {
  data: DataV2 | null;
  newUpdateAuthority?: string | null;
  primarySaleHappened?: boolean | null;
  isMutable?: boolean | null;
}): Uint8Array {
  const parts: Uint8Array[] = [u8(15)];
  if (args.data) {
    const d = args.data;
    parts.push(u8(1), borshString(d.name), borshString(d.symbol), borshString(d.uri), u16le(d.sellerFeeBasisPoints));
    if (d.creators) {
      parts.push(u8(1), u32le(d.creators.length));
      for (const c of d.creators) parts.push(pk(c.address), u8(c.verified ? 1 : 0), u8(c.share));
    } else parts.push(u8(0));
    parts.push(d.collection ? concat([u8(1), u8(d.collection.verified ? 1 : 0), pk(d.collection.key)]) : u8(0));
    parts.push(d.uses ? concat([u8(1), u8(d.uses.useMethod), u64le(d.uses.remaining), u64le(d.uses.total)]) : u8(0));
  } else parts.push(u8(0));
  parts.push(args.newUpdateAuthority ? concat([u8(1), pk(args.newUpdateAuthority)]) : u8(0));
  parts.push(args.primarySaleHappened == null ? u8(0) : concat([u8(1), u8(args.primarySaleHappened ? 1 : 0)]));
  parts.push(args.isMutable == null ? u8(0) : concat([u8(1), u8(args.isMutable ? 1 : 0)]));
  return concat(parts);
}

export function updateMetadataInstruction(metadata: PublicKey, updateAuthority: PublicKey, data: Uint8Array): TransactionInstruction {
  return new TransactionInstruction({
    programId: TOKEN_METADATA_PROGRAM_ID,
    keys: [
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: updateAuthority, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(data),
  });
}

/** New on-chain data keeping creators / royalties / collection / uses as they are. */
export function nextDataV2(current: MetadataAccount, name: string, symbol: string, uri: string): DataV2 {
  if (byteLen(uri) > URI_MAX_BYTES) throw new Error("Metadata URI too long");
  return {
    name,
    symbol,
    uri,
    sellerFeeBasisPoints: current.sellerFeeBasisPoints,
    creators: current.creators,
    collection: current.collection,
    uses: current.uses,
  };
}

/* ------------------------------------------------------------------ */
/* Mint-more amount math                                               */
/* ------------------------------------------------------------------ */

/**
 * "1,000.5" with 6 decimals → 1000500000n. Null when empty, zero, negative,
 * has more fractional digits than `decimals`, or does not fit in u64.
 */
export function parseUiAmount(s: string, decimals: number): bigint | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  const t = String(s ?? "").replace(/[,\s_]/g, "");
  const m = /^(\d{0,20})(?:\.(\d*))?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = m[1] || "0";
  const frac = (m[2] || "").replace(/0+$/, "");
  if (frac.length > decimals) return null;
  let pow = BigInt(1);
  for (let i = 0; i < decimals; i++) pow *= BigInt(10);
  const raw = BigInt(whole) * pow + (frac ? BigInt(frac.padEnd(decimals, "0")) : BigInt(0));
  if (raw <= BigInt(0) || raw > U64_MAX) return null;
  return raw;
}

/** Raw amount → "1,000.5" (exact). */
export function formatRawAmount(raw: bigint | string, decimals: number): string {
  const v = typeof raw === "bigint" ? raw : BigInt(raw);
  let pow = BigInt(1);
  for (let i = 0; i < decimals; i++) pow *= BigInt(10);
  const whole = (v / pow).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = decimals ? (v % pow).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  return frac ? `${whole}.${frac}` : whole;
}

/** Most raw units that can still be minted on top of `supply`. */
export function mintHeadroom(supply: bigint): bigint {
  return supply >= U64_MAX ? BigInt(0) : U64_MAX - supply;
}

/* ------------------------------------------------------------------ */
/* Authority checks                                                   */
/* ------------------------------------------------------------------ */

export type TokenState = {
  mint: string;
  programId: string;
  decimals: number;
  supply: string; // raw u64
  mintAuthority: string | null;
  freezeAuthority: string | null;
  metadata: MetadataAccount | null;
};

export type Capabilities = {
  updateMetadata: boolean;
  mint: boolean;
  revokeMint: boolean;
  revokeFreeze: boolean;
  lock: boolean;
};

export type AuthorityView = {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  metadata: { updateAuthority: string; isMutable: boolean } | null;
};

export function capabilitiesFor(state: AuthorityView, wallet: string | null | undefined): Capabilities {
  const w = wallet || "";
  const isUpdate = !!w && !!state.metadata && state.metadata.updateAuthority === w && state.metadata.isMutable;
  const isMint = !!w && state.mintAuthority === w;
  return {
    updateMetadata: isUpdate,
    mint: isMint,
    revokeMint: isMint,
    revokeFreeze: !!w && state.freezeAuthority === w,
    lock: isUpdate,
  };
}

export function canDo(cap: Capabilities, action: ManageAction): boolean {
  switch (action) {
    case "update":
      return cap.updateMetadata;
    case "mint":
      return cap.mint;
    case "revokeMint":
      return cap.revokeMint;
    case "revokeFreeze":
      return cap.revokeFreeze;
    case "lock":
      return cap.lock;
    case "burn":
      return true; // any holder; the balance check decides
  }
}

export function denyReason(state: AuthorityView, action: ManageAction): string {
  switch (action) {
    case "update":
    case "lock":
      if (!state.metadata) return "This token has no Metaplex metadata.";
      if (!state.metadata.isMutable) return "This token's metadata is locked.";
      return "Your wallet isn't this token's update authority.";
    case "mint":
    case "revokeMint":
      return state.mintAuthority ? "Your wallet isn't this token's mint authority." : "Minting is already disabled.";
    case "revokeFreeze":
      return state.freezeAuthority ? "Your wallet isn't this token's freeze authority." : "Freeze authority is already revoked.";
    case "burn":
      return "Your wallet doesn't hold this token";
  }
}

/* ------------------------------------------------------------------ */
/* Input validation                                                    */
/* ------------------------------------------------------------------ */

const CONTROL = /[\u0000-\u001f\u007f]/;

export function validateNameSymbol(nameRaw: unknown, symbolRaw: unknown): { ok: true; name: string; symbol: string } | { ok: false; error: string } {
  const name = String(nameRaw ?? "").trim();
  const symbol = String(symbolRaw ?? "").trim().toUpperCase();
  if (!name) return { ok: false, error: "Token name is required" };
  if (byteLen(name) > NAME_MAX_BYTES || CONTROL.test(name)) return { ok: false, error: `Name must be ${NAME_MAX_BYTES} characters or fewer` };
  if (!symbol) return { ok: false, error: "Ticker is required" };
  if (byteLen(symbol) > SYMBOL_MAX_BYTES || /\s/.test(symbol) || CONTROL.test(symbol)) {
    return { ok: false, error: `Ticker must be ${SYMBOL_MAX_BYTES} characters or fewer, no spaces` };
  }
  return { ok: true, name, symbol };
}

/**
 * Parse a base58 address (cleaned of whitespace/invisible chars/URI wrappers);
 * `wallet` also requires an on-curve key (no PDAs).
 */
export function parseAddress(s: unknown, wallet = false): PublicKey | null {
  return parseSolanaAddress(s, { requireOnCurve: wallet });
}

export function tokenProgramFor(programId: string): PublicKey | null {
  if (programId === TOKEN_PROGRAM_ID.toBase58()) return TOKEN_PROGRAM_ID;
  if (programId === TOKEN_2022_PROGRAM_ID.toBase58()) return TOKEN_2022_PROGRAM_ID;
  return null;
}

/* ------------------------------------------------------------------ */
/* Instruction builders                                                */
/* ------------------------------------------------------------------ */

function budget(): TransactionInstruction[] {
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: MANAGE_CU_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: MANAGE_CU_PRICE_MICROLAMPORTS }),
  ];
}

export function buildMintMoreInstructions(opts: {
  payer: PublicKey;
  authority: PublicKey;
  mint: PublicKey;
  recipient: PublicKey;
  rawAmount: bigint;
  programId: PublicKey;
}): TransactionInstruction[] {
  const ata = getAssociatedTokenAddressSync(opts.mint, opts.recipient, true, opts.programId);
  return [
    ...budget(),
    createAssociatedTokenAccountIdempotentInstruction(opts.payer, ata, opts.recipient, opts.mint, opts.programId),
    createMintToInstruction(opts.mint, ata, opts.authority, opts.rawAmount, [], opts.programId),
  ];
}

export function buildRevokeInstructions(opts: {
  authority: PublicKey;
  mint: PublicKey;
  kind: "mint" | "freeze";
  programId: PublicKey;
}): TransactionInstruction[] {
  return [
    ...budget(),
    createSetAuthorityInstruction(
      opts.mint,
      opts.authority,
      opts.kind === "mint" ? AuthorityType.MintTokens : AuthorityType.FreezeAccount,
      null,
      [],
      opts.programId,
    ),
  ];
}

export function buildUpdateMetadataInstructions(opts: {
  metadata: PublicKey;
  authority: PublicKey;
  data: DataV2 | null;
  lock: boolean;
}): TransactionInstruction[] {
  return [
    ...budget(),
    updateMetadataInstruction(opts.metadata, opts.authority, encodeUpdateMetadataV2({ data: opts.data, isMutable: opts.lock ? false : null })),
  ];
}

/* ------------------------------------------------------------------ */
/* Burn (any holder; no authority needed)                              */
/* ------------------------------------------------------------------ */

export type HolderBalance = {
  /** null when the wallet has no token account for this mint. */
  account: string | null;
  raw: string;
  ui: string;
  frozen: boolean;
};

export function emptyBalance(): HolderBalance {
  return { account: null, raw: "0", ui: "0", frozen: false };
}

/** Check a burn amount against the holder's raw balance. */
export function validateBurn(
  amount: string,
  decimals: number,
  balance: HolderBalance | null | undefined,
): { ok: true; raw: bigint } | { ok: false; error: string } {
  const raw = parseUiAmount(amount, decimals);
  if (raw === null) return { ok: false, error: `Enter an amount above 0 with at most ${decimals} decimals` };
  if (!balance || !balance.account) return { ok: false, error: "Your wallet doesn't hold this token" };
  if (balance.frozen) return { ok: false, error: "Your token account is frozen" };
  const have = BigInt(balance.raw || "0");
  if (have <= BigInt(0)) return { ok: false, error: "Your wallet doesn't hold this token" };
  if (raw > have) return { ok: false, error: `Not enough tokens: you have ${formatRawAmount(have, decimals)}` };
  return { ok: true, raw };
}

/** pct% of a raw balance, rounded down (exact BigInt). 100% = the whole balance. */
export function percentOfRaw(raw: bigint | string, pct: number): bigint {
  const v = typeof raw === "bigint" ? raw : BigInt(raw || "0");
  if (!Number.isInteger(pct) || pct <= 0) return BigInt(0);
  if (pct >= 100) return v;
  return (v * BigInt(pct)) / BigInt(100);
}

/** BurnChecked from the holder's ATA, signed by the holder. Sponsored: fee payer is the dev wallet. */
export function buildBurnInstructions(opts: {
  owner: PublicKey;
  mint: PublicKey;
  ownerAta: PublicKey;
  rawAmount: bigint;
  decimals: number;
  programId: PublicKey;
}): TransactionInstruction[] {
  return [
    ...budget(),
    createBurnCheckedInstruction(opts.ownerAta, opts.mint, opts.owner, opts.rawAmount, opts.decimals, [], opts.programId),
  ];
}
