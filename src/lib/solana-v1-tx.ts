/**
 * Solana Transaction v1 (SIMD-0385 / SIMD-0296, 4,096-byte) builder, signer,
 * parser, and HTTP JSON-RPC helpers.
 *
 * Wire format (SIMD-0385):
 *   VersionByte (u8 = 0x81 / 129)
 *   LegacyHeader (numRequiredSignatures: u8, numReadonlySigned: u8, numReadonlyUnsigned: u8)
 *   TransactionConfigMask (u32 LE)
 *   LifetimeSpecifier ([u8; 32], recent blockhash)
 *   NumInstructions (u8, <= 64)
 *   NumAddresses (u8, <= 64)
 *   Addresses ([[u8; 32]], length NumAddresses, strictly deduplicated)
 *   ConfigValues ([[u8; 4]], length popcount(TransactionConfigMask))
 *   InstructionHeaders ([(programIdx: u8, numAccounts: u8, dataLen: u16 LE)], length NumInstructions)
 *   InstructionPayloads (concatenated [accountIndexes, data] per instruction)
 *   Signatures ([[u8; 64]], length numRequiredSignatures, no length prefix)
 *
 * Each signature signs the exact message bytes preceding Signatures (starting at 0x81).
 */
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";

export const SOLANA_V1_VERSION_BYTE = 0x81; // 129
export const SOLANA_V1_MAX_TX_BYTES = 4096;
export const SOLANA_V1_MAX_ACCOUNTS = 64;
export const SOLANA_V1_MAX_INSTRUCTIONS = 64;
export const SOLANA_V1_MAX_SIGNATURES = 12;
export const SOLANA_V1_MAX_ACCOUNTS_PER_IX = 255;
export const SOLANA_V1_MIN_HEAP_BYTES = 32 * 1024;
export const SOLANA_V1_MAX_HEAP_BYTES = 256 * 1024;
export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";

/** TransactionConfigMask bit flags (SIMD-0385). */
export const V1_CONFIG_MASK = {
  PRIORITY_FEE: 0x03, // bits [0, 1]: 8-byte LE u64 total lamports (both bits MUST be set)
  COMPUTE_UNIT_LIMIT: 0x04, // bit 2: 4-byte LE u32
  LOADED_ACCOUNTS_DATA_SIZE_LIMIT: 0x08, // bit 3: 4-byte LE u32
  HEAP_SIZE: 0x10, // bit 4: 4-byte LE u32 (multiple of 1 KiB in [32 KiB, 256 KiB])
} as const;

export interface V1TransactionConfig {
  /** Total priority fee in lamports (NOT microLamports/CU). */
  priorityFeeLamports?: bigint | number;
  /** Compute unit limit (defaults to 0 in v1 if omitted — always set!). */
  computeUnitLimit?: number;
  /** Loaded accounts data size limit in bytes (defaults to 0 in v1 if omitted — always set!). */
  loadedAccountsDataSizeLimit?: number;
  /** Optional heap size in bytes; must be a multiple of 1024 in [32768, 262144]. */
  heapSize?: number;
}

export interface V1AccountMeta {
  pubkey: PublicKey | string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface V1Instruction {
  programId: PublicKey | string;
  keys: V1AccountMeta[];
  data: Uint8Array;
}

export interface V1Signer {
  publicKey: PublicKey | string | Uint8Array;
  secretKey: Uint8Array;
}

export interface BuildV1TransactionParams {
  feePayer: PublicKey | string;
  recentBlockhash: string;
  instructions: Array<V1Instruction | TransactionInstruction>;
  config: V1TransactionConfig;
  /** Signers matching required signer addresses. If omitted/partial, missing slots are 64 zero bytes (useful for sigVerify:false simulation). */
  signers?: V1Signer[];
  /** Require every required signer to be provided (default true). Set false only for unsigned simulation. */
  requireAllSignatures?: boolean;
}

export interface BuiltV1Transaction {
  /** Full wire transaction bytes (messageBytes || signatures). */
  raw: Uint8Array;
  /** Message bytes signed by each signer (starts with 0x81). */
  messageBytes: Uint8Array;
  /** Base64-encoded wire transaction for JSON-RPC simulateTransaction / sendTransaction. */
  base64: string;
  /** First signature (fee payer) encoded in base58 — the Solana transaction signature. */
  signature: string;
  /** Ordered, deduplicated account addresses (base58). */
  accountKeys: string[];
  numRequiredSignatures: number;
  numReadonlySignedAccounts: number;
  numReadonlyUnsignedAccounts: number;
  numInstructions: number;
  configMask: number;
}

export interface ParsedV1Transaction {
  versionByte: number;
  numRequiredSignatures: number;
  numReadonlySignedAccounts: number;
  numReadonlyUnsignedAccounts: number;
  configMask: number;
  recentBlockhash: string;
  numInstructions: number;
  numAddresses: number;
  accountKeys: string[];
  config: V1TransactionConfig;
  instructions: Array<{
    programIdIndex: number;
    accountKeyIndexes: number[];
    data: Uint8Array;
  }>;
  signatures: Uint8Array[];
  messageBytes: Uint8Array;
}

function toPubkeyString(pk: PublicKey | string | Uint8Array): string {
  if (typeof pk === "string") return new PublicKey(pk).toBase58();
  if (pk instanceof Uint8Array) return new PublicKey(pk).toBase58();
  return pk.toBase58();
}

function toPubkeyBytes(pk: string): Uint8Array {
  return new PublicKey(pk).toBytes();
}

/** Convert Umi TransactionBuilder instructions into V1Instruction[]. */
export function umiInstructionsToV1(
  instructions: ReadonlyArray<{
    programId: { toString(): string };
    keys: ReadonlyArray<{ pubkey: { toString(): string }; isSigner: boolean; isWritable: boolean }>;
    data: Uint8Array;
  }>,
): V1Instruction[] {
  return instructions.map((ix) => ({
    programId: ix.programId.toString(),
    keys: ix.keys.map((k) => ({
      pubkey: k.pubkey.toString(),
      isSigner: Boolean(k.isSigner),
      isWritable: Boolean(k.isWritable),
    })),
    data: ix.data instanceof Uint8Array ? ix.data : new Uint8Array(ix.data),
  }));
}

function encodeConfig(config: V1TransactionConfig): { mask: number; bytes: Uint8Array } {
  let mask = 0;
  const parts: Uint8Array[] = [];

  if (config.priorityFeeLamports !== undefined) {
    const fee = BigInt(config.priorityFeeLamports);
    if (fee < BigInt(0) || fee > BigInt("0xffffffffffffffff")) {
      throw new RangeError(`priorityFeeLamports out of u64 range: ${fee}`);
    }
    mask |= V1_CONFIG_MASK.PRIORITY_FEE;
    const buf = new Uint8Array(8);
    new DataView(buf.buffer).setBigUint64(0, fee, true);
    parts.push(buf);
  }

  if (config.computeUnitLimit !== undefined) {
    const cu = config.computeUnitLimit;
    if (!Number.isInteger(cu) || cu < 0 || cu > 0xffff_ffff) {
      throw new RangeError(`computeUnitLimit out of u32 range: ${cu}`);
    }
    mask |= V1_CONFIG_MASK.COMPUTE_UNIT_LIMIT;
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, cu, true);
    parts.push(buf);
  }

  if (config.loadedAccountsDataSizeLimit !== undefined) {
    const loaded = config.loadedAccountsDataSizeLimit;
    if (!Number.isInteger(loaded) || loaded < 0 || loaded > 0xffff_ffff) {
      throw new RangeError(`loadedAccountsDataSizeLimit out of u32 range: ${loaded}`);
    }
    mask |= V1_CONFIG_MASK.LOADED_ACCOUNTS_DATA_SIZE_LIMIT;
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, loaded, true);
    parts.push(buf);
  }

  if (config.heapSize !== undefined) {
    const heap = config.heapSize;
    if (
      !Number.isInteger(heap) ||
      heap < SOLANA_V1_MIN_HEAP_BYTES ||
      heap > SOLANA_V1_MAX_HEAP_BYTES ||
      heap % 1024 !== 0
    ) {
      throw new RangeError(
        `heapSize must be a multiple of 1024 in [${SOLANA_V1_MIN_HEAP_BYTES}, ${SOLANA_V1_MAX_HEAP_BYTES}]: ${heap}`,
      );
    }
    mask |= V1_CONFIG_MASK.HEAP_SIZE;
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, heap, true);
    parts.push(buf);
  }

  const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
  const bytes = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    bytes.set(p, offset);
    offset += p.length;
  }
  return { mask, bytes };
}

/**
 * Compile and sign a Solana SIMD-0385 v1 transaction.
 */
export function buildV1Transaction(params: BuildV1TransactionParams): BuiltV1Transaction {
  const { instructions, config, signers = [], requireAllSignatures = true } = params;

  if (instructions.length === 0) {
    throw new Error("v1 transaction requires at least one instruction");
  }
  if (instructions.length > SOLANA_V1_MAX_INSTRUCTIONS) {
    throw new Error(
      `v1 transaction has ${instructions.length} instructions (max ${SOLANA_V1_MAX_INSTRUCTIONS})`,
    );
  }

  const feePayerStr = toPubkeyString(params.feePayer);
  const blockhashBytes = bs58.decode(params.recentBlockhash);
  if (blockhashBytes.length !== 32) {
    throw new Error(`Invalid recentBlockhash length: expected 32 bytes, got ${blockhashBytes.length}`);
  }

  // Deduplicate accounts and merge signer/writable privileges.
  // Fee payer is always a writable signer at index 0.
  const accountFlags = new Map<string, { isSigner: boolean; isWritable: boolean }>();
  accountFlags.set(feePayerStr, { isSigner: true, isWritable: true });

  const normalizedIxs = instructions.map((ix, idx) => {
    const programId = toPubkeyString(ix.programId);
    if (programId === COMPUTE_BUDGET_PROGRAM_ID) {
      throw new Error(
        `Instruction ${idx} uses ComputeBudgetProgram; v1 transactions must use TransactionConfig instead`,
      );
    }
    if (ix.keys.length > SOLANA_V1_MAX_ACCOUNTS_PER_IX) {
      throw new Error(
        `Instruction ${idx} has ${ix.keys.length} accounts (max ${SOLANA_V1_MAX_ACCOUNTS_PER_IX})`,
      );
    }
    const existingProg = accountFlags.get(programId);
    if (!existingProg) {
      accountFlags.set(programId, { isSigner: false, isWritable: false });
    }

    const keys = ix.keys.map((k) => {
      const pk = toPubkeyString(k.pubkey);
      const prev = accountFlags.get(pk);
      if (prev) {
        prev.isSigner = prev.isSigner || k.isSigner;
        prev.isWritable = prev.isWritable || k.isWritable;
      } else {
        accountFlags.set(pk, { isSigner: Boolean(k.isSigner), isWritable: Boolean(k.isWritable) });
      }
      return pk;
    });

    const data = ix.data instanceof Uint8Array ? ix.data : new Uint8Array(ix.data);
    if (data.length > 0xffff) {
      throw new Error(`Instruction ${idx} data length ${data.length} exceeds u16 max`);
    }
    return { programId, keys, data };
  });

  // Partition into the 4 SIMD-0385 address groups (fee payer first in writable signers).
  const writableSigners: string[] = [feePayerStr];
  const readonlySigners: string[] = [];
  const writableNonSigners: string[] = [];
  const readonlyNonSigners: string[] = [];

  for (const [pk, flags] of accountFlags.entries()) {
    if (pk === feePayerStr) continue;
    if (flags.isSigner && flags.isWritable) {
      writableSigners.push(pk);
    } else if (flags.isSigner && !flags.isWritable) {
      readonlySigners.push(pk);
    } else if (!flags.isSigner && flags.isWritable) {
      writableNonSigners.push(pk);
    } else {
      readonlyNonSigners.push(pk);
    }
  }

  const accountKeys = [
    ...writableSigners,
    ...readonlySigners,
    ...writableNonSigners,
    ...readonlyNonSigners,
  ];

  const numAddresses = accountKeys.length;
  const numRequiredSignatures = writableSigners.length + readonlySigners.length;
  const numReadonlySignedAccounts = readonlySigners.length;
  const numReadonlyUnsignedAccounts = readonlyNonSigners.length;

  if (numAddresses > SOLANA_V1_MAX_ACCOUNTS) {
    throw new Error(`v1 transaction has ${numAddresses} accounts (max ${SOLANA_V1_MAX_ACCOUNTS})`);
  }
  if (numRequiredSignatures > SOLANA_V1_MAX_SIGNATURES) {
    throw new Error(
      `v1 transaction requires ${numRequiredSignatures} signatures (max ${SOLANA_V1_MAX_SIGNATURES})`,
    );
  }

  const indexByKey = new Map<string, number>();
  accountKeys.forEach((pk, i) => indexByKey.set(pk, i));

  const { mask: configMask, bytes: configBytes } = encodeConfig(config);

  // Calculate exact message byte length.
  // Fixed header: VersionByte(1) + LegacyHeader(3) + ConfigMask(4) + Blockhash(32) + NumIx(1) + NumAddr(1) = 42 bytes
  const headerLen = 42;
  const addressesLen = numAddresses * 32;
  const ixHeadersLen = normalizedIxs.length * 4;
  let ixPayloadsLen = 0;
  for (const ix of normalizedIxs) {
    ixPayloadsLen += ix.keys.length + ix.data.length;
  }

  const messageLen = headerLen + addressesLen + configBytes.length + ixHeadersLen + ixPayloadsLen;
  const signaturesLen = numRequiredSignatures * 64;
  const totalLen = messageLen + signaturesLen;

  if (totalLen > SOLANA_V1_MAX_TX_BYTES) {
    throw new Error(`v1 transaction is ${totalLen} bytes (max ${SOLANA_V1_MAX_TX_BYTES})`);
  }

  const raw = new Uint8Array(totalLen);
  const view = new DataView(raw.buffer);
  let pos = 0;

  // 1. VersionByte
  raw[pos++] = SOLANA_V1_VERSION_BYTE;

  // 2. LegacyHeader
  raw[pos++] = numRequiredSignatures;
  raw[pos++] = numReadonlySignedAccounts;
  raw[pos++] = numReadonlyUnsignedAccounts;

  // 3. TransactionConfigMask (u32 LE)
  view.setUint32(pos, configMask, true);
  pos += 4;

  // 4. LifetimeSpecifier (32-byte blockhash)
  raw.set(blockhashBytes, pos);
  pos += 32;

  // 5. NumInstructions & NumAddresses
  raw[pos++] = normalizedIxs.length;
  raw[pos++] = numAddresses;

  // 6. Addresses
  for (const pk of accountKeys) {
    raw.set(toPubkeyBytes(pk), pos);
    pos += 32;
  }

  // 7. ConfigValues
  raw.set(configBytes, pos);
  pos += configBytes.length;

  // 8. InstructionHeaders (u8 programIdx, u8 numAccounts, u16 LE dataLen)
  for (const ix of normalizedIxs) {
    const progIdx = indexByKey.get(ix.programId)!;
    raw[pos++] = progIdx;
    raw[pos++] = ix.keys.length;
    view.setUint16(pos, ix.data.length, true);
    pos += 2;
  }

  // 9. InstructionPayloads (concatenated [accountIndexes, data] per ix)
  for (const ix of normalizedIxs) {
    for (const k of ix.keys) {
      raw[pos++] = indexByKey.get(k)!;
    }
    raw.set(ix.data, pos);
    pos += ix.data.length;
  }

  if (pos !== messageLen) {
    throw new Error(`Internal v1 serialization mismatch: pos=${pos} expected=${messageLen}`);
  }

  const messageBytes = raw.subarray(0, messageLen);

  // 10. Signatures (appended at tail with NO length prefix)
  const signerByPubkey = new Map<string, Uint8Array>();
  for (const s of signers) {
    signerByPubkey.set(toPubkeyString(s.publicKey), s.secretKey);
  }

  for (let i = 0; i < numRequiredSignatures; i++) {
    const signerPk = accountKeys[i];
    const secretKey = signerByPubkey.get(signerPk);
    if (!secretKey) {
      if (requireAllSignatures) {
        throw new Error(`Missing required signer for v1 transaction: ${signerPk}`);
      }
      // Leave 64 zero bytes for unsigned simulation (sigVerify: false)
      pos += 64;
      continue;
    }
    const sig = nacl.sign.detached(messageBytes, secretKey);
    raw.set(sig, pos);
    pos += 64;
  }

  const firstSig = raw.subarray(messageLen, messageLen + 64);
  const signature = bs58.encode(firstSig);
  const base64 = Buffer.from(raw).toString("base64");

  return {
    raw,
    messageBytes: new Uint8Array(messageBytes),
    base64,
    signature,
    accountKeys,
    numRequiredSignatures,
    numReadonlySignedAccounts,
    numReadonlyUnsignedAccounts,
    numInstructions: normalizedIxs.length,
    configMask,
  };
}

/**
 * Parse a serialized SIMD-0385 v1 transaction back into its structured fields.
 */
export function parseV1Transaction(raw: Uint8Array): ParsedV1Transaction {
  if (raw.length < 42) {
    throw new Error(`v1 transaction too short: ${raw.length} bytes`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let pos = 0;

  const versionByte = raw[pos++];
  if (versionByte !== SOLANA_V1_VERSION_BYTE) {
    throw new Error(`Expected v1 version byte 0x81, got 0x${versionByte.toString(16)}`);
  }

  const numRequiredSignatures = raw[pos++];
  const numReadonlySignedAccounts = raw[pos++];
  const numReadonlyUnsignedAccounts = raw[pos++];

  const configMask = view.getUint32(pos, true);
  pos += 4;

  const recentBlockhash = bs58.encode(raw.subarray(pos, pos + 32));
  pos += 32;

  const numInstructions = raw[pos++];
  const numAddresses = raw[pos++];

  const accountKeys: string[] = [];
  for (let i = 0; i < numAddresses; i++) {
    accountKeys.push(new PublicKey(raw.subarray(pos, pos + 32)).toBase58());
    pos += 32;
  }

  const config: V1TransactionConfig = {};
  const hasLow = (configMask & 0x01) !== 0;
  const hasHigh = (configMask & 0x02) !== 0;
  if (hasLow !== hasHigh) {
    throw new Error(`Invalid priority fee mask bits in configMask: 0x${configMask.toString(16)}`);
  }
  if (hasLow && hasHigh) {
    config.priorityFeeLamports = view.getBigUint64(pos, true);
    pos += 8;
  }
  if ((configMask & V1_CONFIG_MASK.COMPUTE_UNIT_LIMIT) !== 0) {
    config.computeUnitLimit = view.getUint32(pos, true);
    pos += 4;
  }
  if ((configMask & V1_CONFIG_MASK.LOADED_ACCOUNTS_DATA_SIZE_LIMIT) !== 0) {
    config.loadedAccountsDataSizeLimit = view.getUint32(pos, true);
    pos += 4;
  }
  if ((configMask & V1_CONFIG_MASK.HEAP_SIZE) !== 0) {
    config.heapSize = view.getUint32(pos, true);
    pos += 4;
  }

  const ixHeaders: Array<{ programIdIndex: number; numAccounts: number; dataLen: number }> = [];
  for (let i = 0; i < numInstructions; i++) {
    const programIdIndex = raw[pos++];
    const numAccounts = raw[pos++];
    const dataLen = view.getUint16(pos, true);
    pos += 2;
    ixHeaders.push({ programIdIndex, numAccounts, dataLen });
  }

  const instructions: ParsedV1Transaction["instructions"] = [];
  for (const h of ixHeaders) {
    const accountKeyIndexes: number[] = [];
    for (let j = 0; j < h.numAccounts; j++) {
      accountKeyIndexes.push(raw[pos++]);
    }
    const data = new Uint8Array(raw.subarray(pos, pos + h.dataLen));
    pos += h.dataLen;
    instructions.push({ programIdIndex: h.programIdIndex, accountKeyIndexes, data });
  }

  const messageBytes = new Uint8Array(raw.subarray(0, pos));
  const expectedTail = numRequiredSignatures * 64;
  if (raw.length - pos !== expectedTail) {
    throw new Error(
      `Signature tail length mismatch: remaining=${raw.length - pos}, expected=${expectedTail}`,
    );
  }

  const signatures: Uint8Array[] = [];
  for (let i = 0; i < numRequiredSignatures; i++) {
    signatures.push(new Uint8Array(raw.subarray(pos, pos + 64)));
    pos += 64;
  }

  return {
    versionByte,
    numRequiredSignatures,
    numReadonlySignedAccounts,
    numReadonlyUnsignedAccounts,
    configMask,
    recentBlockhash,
    numInstructions,
    numAddresses,
    accountKeys,
    config,
    instructions,
    signatures,
    messageBytes,
  };
}

/**
 * Verify every Ed25519 signature in a serialized v1 transaction against its
 * corresponding required signer public key and the exact v1 message bytes.
 */
/** Returns true if raw wire bytes begin with the SIMD-0385 v1 version byte (0x81). */
export function isV1TransactionBytes(raw: Uint8Array): boolean {
  return raw.length > 0 && raw[0] === SOLANA_V1_VERSION_BYTE;
}

/**
 * Reconstruct TransactionInstruction objects from a parsed v1 transaction,
 * preserving message-level signer and writable privileges for each account.
 */
export function v1ParsedToInstructions(parsed: ParsedV1Transaction): TransactionInstruction[] {
  const {
    accountKeys,
    numRequiredSignatures,
    numReadonlySignedAccounts,
    numReadonlyUnsignedAccounts,
    instructions,
  } = parsed;
  const numWritableSigned = numRequiredSignatures - numReadonlySignedAccounts;
  const numWritableUnsignedEnd = accountKeys.length - numReadonlyUnsignedAccounts;
  const pubkeys = accountKeys.map((k) => new PublicKey(k));

  return instructions.map((ix) => {
    const programId = pubkeys[ix.programIdIndex];
    if (!programId) {
      throw new Error(`v1 instruction programIdIndex out of range: ${ix.programIdIndex}`);
    }
    const keys = ix.accountKeyIndexes.map((idx) => {
      const pubkey = pubkeys[idx];
      if (!pubkey) {
        throw new Error(`v1 instruction account index out of range: ${idx}`);
      }
      const isSigner = idx < numRequiredSignatures;
      const isWritable = isSigner
        ? idx < numWritableSigned
        : idx < numWritableUnsignedEnd;
      return { pubkey, isSigner, isWritable };
    });
    return new TransactionInstruction({
      programId,
      keys,
      data: Buffer.from(ix.data),
    });
  });
}

/**
 * Splice one or more Ed25519 signatures into their matching required-signer
 * slots on a serialized Solana v1 transaction (SIMD-0385).
 */
export function partialSignV1Transaction(raw: Uint8Array, signers: V1Signer[]): Uint8Array {
  const parsed = parseV1Transaction(raw);
  const required = parsed.accountKeys.slice(0, parsed.numRequiredSignatures);
  const out = new Uint8Array(raw);
  for (const signer of signers) {
    const pubkeyStr = toPubkeyString(signer.publicKey);
    const idx = required.indexOf(pubkeyStr);
    if (idx < 0) {
      throw new Error(`Signer ${pubkeyStr} is not a required signer on this v1 transaction`);
    }
    const sig = nacl.sign.detached(parsed.messageBytes, signer.secretKey);
    out.set(sig, parsed.messageBytes.length + idx * 64);
  }
  return out;
}

/** Sign a serialized Solana v1 transaction with a single signer. */
export function signV1Transaction(raw: Uint8Array, signer: V1Signer): Uint8Array {
  return partialSignV1Transaction(raw, [signer]);
}

export function verifyV1TransactionSignatures(raw: Uint8Array): boolean {
  const parsed = parseV1Transaction(raw);
  for (let i = 0; i < parsed.numRequiredSignatures; i++) {
    const pubkeyBytes = new PublicKey(parsed.accountKeys[i]).toBytes();
    const ok = nacl.sign.detached.verify(parsed.messageBytes, parsed.signatures[i], pubkeyBytes);
    if (!ok) return false;
  }
  return true;
}

export interface V1RpcError extends Error {
  code?: number;
  logs?: string[];
}

async function jsonRpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  timeoutMs = 20_000,
): Promise<T> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`RPC ${method} HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    result?: T;
    error?: { code?: number; message?: string; data?: { logs?: string[] } };
  };
  if (json.error) {
    const err: V1RpcError = new Error(json.error.message || `RPC ${method} error`);
    err.code = json.error.code;
    if (Array.isArray(json.error.data?.logs)) {
      err.logs = json.error.data.logs;
    }
    throw err;
  }
  return json.result as T;
}

export interface SimulateV1Result {
  err: unknown;
  logs: string[] | null;
  unitsConsumed?: number;
  loadedAccountsDataSize?: number;
}

/**
 * Simulate a v1 transaction over HTTP JSON-RPC using mandatory base64 encoding.
 */
export async function simulateV1Transaction(
  rpcUrl: string,
  tx: BuiltV1Transaction | string,
  opts?: { sigVerify?: boolean; replaceRecentBlockhash?: boolean; commitment?: "processed" | "confirmed" | "finalized" },
): Promise<SimulateV1Result> {
  const base64 = typeof tx === "string" ? tx : tx.base64;
  const result = await jsonRpc<{ value: SimulateV1Result }>(rpcUrl, "simulateTransaction", [
    base64,
    {
      encoding: "base64",
      commitment: opts?.commitment ?? "confirmed",
      sigVerify: opts?.sigVerify ?? false,
      replaceRecentBlockhash: opts?.replaceRecentBlockhash ?? false,
    },
  ]);
  return result.value;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Send & confirm a Solana v1 transaction over pure HTTP JSON-RPC (base64 encoding).
 * Rebuilds with a fresh blockhash on expiry; avoids WebSocket signatureSubscribe
 * which stalls in Cloudflare Workers.
 */
export async function sendAndConfirmV1Transaction(
  rpcUrl: string,
  buildForBlockhash: (recentBlockhash: string) => BuiltV1Transaction,
  opts?: { maxAttempts?: number; label?: string },
): Promise<string> {
  const maxAttempts = opts?.maxAttempts ?? 3;
  const label = opts?.label ?? "Transaction";
  let lastErr: Error = new Error(`${label} failed to confirm`);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const bhRes = await jsonRpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
      rpcUrl,
      "getLatestBlockhash",
      [{ commitment: "confirmed" }],
    );
    const bh = bhRes.value;
    const built = buildForBlockhash(bh.blockhash);

    const sig = await jsonRpc<string>(rpcUrl, "sendTransaction", [
      built.base64,
      {
        encoding: "base64",
        skipPreflight: false,
        maxRetries: 0,
        preflightCommitment: "confirmed",
      },
    ]);

    const deadlineMs = Date.now() + 35_000;
    let poll = 0;

    while (Date.now() < deadlineMs) {
      await sleep(750);
      poll++;

      try {
        const stRes = await jsonRpc<{
          value: Array<{ err: unknown; confirmationStatus?: string } | null>;
        }>(rpcUrl, "getSignatureStatuses", [[sig], { searchTransactionHistory: false }]);
        const st = stRes.value[0];
        if (st) {
          if (st.err) {
            throw new Error(`${label} failed on-chain: ${JSON.stringify(st.err)}`);
          }
          if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
            return sig;
          }
        }
      } catch (e) {
        if (e instanceof Error && e.message.includes("failed on-chain")) throw e;
      }

      // Rebroadcast every ~2.25s while waiting
      if (poll % 3 === 0) {
        await jsonRpc<string>(rpcUrl, "sendTransaction", [
          built.base64,
          { encoding: "base64", skipPreflight: true, maxRetries: 0 },
        ]).catch(() => {});
      }

      // Check block height expiry every ~4.5s
      if (poll % 6 === 0) {
        const currentHeight = await jsonRpc<number>(rpcUrl, "getBlockHeight", [
          { commitment: "confirmed" },
        ]).catch(() => 0);
        if (currentHeight > bh.lastValidBlockHeight) {
          break;
        }
      }
    }

    // Final history check before retrying so we never double-send a landed tx
    const finalCheck = await jsonRpc<{
      value: Array<{ err: unknown; confirmationStatus?: string } | null>;
    }>(rpcUrl, "getSignatureStatuses", [[sig], { searchTransactionHistory: true }]).catch(
      () => null,
    );
    const finalSt = finalCheck?.value?.[0];
    if (finalSt) {
      if (finalSt.err) {
        throw new Error(`${label} failed on-chain: ${JSON.stringify(finalSt.err)}`);
      }
      if (finalSt.confirmationStatus === "confirmed" || finalSt.confirmationStatus === "finalized") {
        return sig;
      }
    }

    lastErr = new Error(`${label} expired before confirmation (attempt ${attempt}/${maxAttempts})`);
  }

  throw lastErr;
}
