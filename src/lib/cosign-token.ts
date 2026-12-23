/**
 * Stateless AES-256-GCM co-sign tokens for Phantom "sign first" flows.
 *
 * When an external wallet (Phantom, Solflare, etc.) signs a multi-signer
 * transaction (e.g. sponsored /curve, /create, /manage or /pool with an
 * ephemeral position-NFT mint), Phantom's security rules require the user
 * wallet to sign FIRST on an unsigned transaction, and the backend to add
 * sponsor / ephemeral signatures AFTERWARD.
 *
 * Security invariant: the server NEVER co-signs an arbitrary client tx.
 * The build route seals SHA-256(tx.serializeMessage()), a canonical core hash
 * of feePayer + blockhash + non-guard instructions, the expected user pubkey,
 * any ephemeral keypair secrets, and a short expiry into an AES-256-GCM token.
 * On submit (/api/tx/cosign), the server verifies:
 *   1. GCM authentication & expiry
 *   2. Exact SHA-256 match of the submitted tx's serialized message bytes, OR
 *      exact core-hash match when the wallet only injected safe guard
 *      instructions (read-only Phantom Lighthouse assertions and/or capped
 *      ComputeBudget instructions)
 *   3. Cryptographic validity of the user's Ed25519 signature over the actual
 *      message bytes being co-signed
 * Only then does it add the sponsor / ephemeral signatures and broadcast.
 */
import { Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import {
  type BuiltV1Transaction,
  type ParsedV1Transaction,
  isV1TransactionBytes,
  parseV1Transaction,
  partialSignV1Transaction,
  v1ParsedToInstructions,
  verifyV1TransactionSignatures,
} from "@/lib/solana-v1-tx";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { loadDevWallet } from "@/lib/create-token/dev-wallet";

const DERIVE_LABEL = "sol.new/cosign/aes-gcm/v1";
const TOKEN_PREFIX = "v1.";
const DEFAULT_TTL_MS = 180_000; // 3 minutes (blockhash lifetime ~60-90s)
const IV_BYTES = 12;

export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
export const LIGHTHOUSE_PROGRAM_ID = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";

const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;
const MAX_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS = BigInt(1_000_000);
const MAX_HEAP_FRAME_BYTES = 256 * 1024;
const MAX_WALLET_GUARD_INSTRUCTIONS = 8;
export const MAX_V1_PRIORITY_FEE_LAMPORTS = BigInt(1_000_000);

export class CosignError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CosignError";
    this.status = status;
  }
}

export type CosignTxVersion = "legacy" | "v1";

export type CosignPayload = {
  v: 1;
  txVersion?: CosignTxVersion;
  msgHash: string;
  coreHash?: string;
  userPubkey: string;
  sponsorPubkey?: string;
  ephemeralSecrets?: string[];
  exp: number;
};

let cachedKey: Promise<CryptoKey> | null = null;
let cachedSecret: string | null = null;

function rawCosignSecret(): string {
  const s =
    process.env.COSIGN_SECRET?.trim() ||
    process.env.MINT_DEV_KEYPAIR?.trim() ||
    process.env.SOL_NEW_API_KEY?.trim() ||
    process.env.MAGIC_LINK_SECRET?.trim();
  if (!s) throw new CosignError("Co-signing is not configured", 503);
  return s;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  if (cachedKey && cachedSecret === secret) return cachedKey;
  cachedSecret = secret;
  cachedKey = (async () => {
    const hmacKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const keyBytes = await crypto.subtle.sign(
      "HMAC",
      hmacKey,
      new TextEncoder().encode(DERIVE_LABEL),
    );
    return crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-GCM" },
      false,
      ["encrypt", "decrypt"],
    );
  })();
  return cachedKey;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function toB64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromB64Url(str: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) throw new CosignError("Invalid co-sign token", 400);
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function isWalletGuardProgram(ix: TransactionInstruction): boolean {
  const pid = ix.programId.toBase58();
  return pid === COMPUTE_BUDGET_PROGRAM_ID || pid === LIGHTHOUSE_PROGRAM_ID;
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return new DataView(buf.buffer, buf.byteOffset + offset, 4).getUint32(0, true);
}

function readBigUint64LE(buf: Uint8Array, offset: number): bigint {
  return new DataView(buf.buffer, buf.byteOffset + offset, 8).getBigUint64(0, true);
}

/**
 * Returns true only for benign wallet-injected instructions that cannot mutate
 * state or drain a sponsor fee payer:
 *   - Phantom Lighthouse assertions (read-only accounts only, no signers)
 *   - Solana ComputeBudget instructions within safe CU / priority-fee caps
 */
export function isSafeWalletGuardInstruction(
  ix: TransactionInstruction,
  coreSigners: ReadonlySet<string>,
  coreWritables: ReadonlySet<string>,
): boolean {
  const pid = ix.programId.toBase58();
  if (pid === LIGHTHOUSE_PROGRAM_ID) {
    // Deserialized Solana messages propagate message-level signer/writable flags
    // onto every instruction referencing that account. Ensure Lighthouse does not
    // introduce any new signer or writable account beyond the core instructions.
    return ix.keys.every(
      (k) =>
        (!k.isSigner || coreSigners.has(k.pubkey.toBase58())) &&
        (!k.isWritable || coreWritables.has(k.pubkey.toBase58())),
    );
  }
  if (pid === COMPUTE_BUDGET_PROGRAM_ID) {
    if (ix.keys.length !== 0 || ix.data.length < 5) return false;
    const tag = ix.data[0];
    if (tag === 1 && ix.data.length === 5) {
      const heapBytes = readUint32LE(ix.data, 1);
      return heapBytes > 0 && heapBytes <= MAX_HEAP_FRAME_BYTES;
    }
    if (tag === 2 && ix.data.length === 5) {
      const units = readUint32LE(ix.data, 1);
      return units > 0 && units <= MAX_COMPUTE_UNIT_LIMIT;
    }
    if (tag === 3 && ix.data.length === 9) {
      const microLamports = readBigUint64LE(ix.data, 1);
      return microLamports <= MAX_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS;
    }
    if (tag === 4 && ix.data.length === 5) {
      return true;
    }
    return false;
  }
  return false;
}

/** Canonical SHA-256 of feePayer + blockhash + non-guard instructions. */
export async function computeCoreTxHash(tx: Transaction): Promise<string> {
  const coreIxs = tx.instructions
    .filter((ix) => !isWalletGuardProgram(ix))
    .map((ix) => ({
      p: ix.programId.toBase58(),
      k: ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner ? 1 : 0, k.isWritable ? 1 : 0]),
      d: Buffer.from(ix.data).toString("base64"),
    }));
  const canonical = JSON.stringify({
    feePayer: tx.feePayer?.toBase58() ?? "",
    recentBlockhash: tx.recentBlockhash ?? "",
    ixs: coreIxs,
  });
  return sha256Hex(new TextEncoder().encode(canonical));
}

/** Canonical SHA-256 of v1 feePayer + blockhash + non-guard instructions. */
export async function computeCoreV1TxHash(parsed: ParsedV1Transaction): Promise<string> {
  const coreIxs = v1ParsedToInstructions(parsed)
    .filter((ix) => !isWalletGuardProgram(ix))
    .map((ix) => ({
      p: ix.programId.toBase58(),
      k: ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner ? 1 : 0, k.isWritable ? 1 : 0]),
      d: Buffer.from(ix.data).toString("base64"),
    }));
  const canonical = JSON.stringify({
    txVersion: "v1",
    feePayer: parsed.accountKeys[0] ?? "",
    recentBlockhash: parsed.recentBlockhash,
    ixs: coreIxs,
  });
  return sha256Hex(new TextEncoder().encode(canonical));
}

function isSafeV1Config(config: ParsedV1Transaction["config"]): boolean {
  if (config.priorityFeeLamports !== undefined && BigInt(config.priorityFeeLamports) > MAX_V1_PRIORITY_FEE_LAMPORTS) {
    return false;
  }
  if (
    config.computeUnitLimit !== undefined &&
    (config.computeUnitLimit <= 0 || config.computeUnitLimit > MAX_COMPUTE_UNIT_LIMIT)
  ) {
    return false;
  }
  if (
    config.heapSize !== undefined &&
    (config.heapSize <= 0 || config.heapSize > MAX_HEAP_FRAME_BYTES)
  ) {
    return false;
  }
  return true;
}

/**
 * Seal an unsigned server-built transaction (legacy or Solana v1 SIMD-0385)
 * into a short-lived AES-GCM token. The returned token binds the exact message
 * bytes (plus canonical core hash for Phantom Lighthouse / ComputeBudget
 * tolerance) to the user signer and any server signers (sponsor and/or
 * ephemeral keypairs).
 */
export async function sealCosignToken(
  opts: (
    | { tx: Transaction; v1Tx?: undefined }
    | { v1Tx: BuiltV1Transaction | Uint8Array; tx?: undefined }
  ) & {
    userPubkey: string;
    sponsorPubkey?: string;
    ephemeralKeypairs?: Keypair[];
    ttlMs?: number;
    nowMs?: number;
  },
): Promise<string> {
  let txVersion: CosignTxVersion;
  let msgHash: string;
  let coreHash: string;

  if (opts.v1Tx !== undefined) {
    txVersion = "v1";
    const raw = opts.v1Tx instanceof Uint8Array ? opts.v1Tx : opts.v1Tx.raw;
    const parsed = parseV1Transaction(raw);
    [msgHash, coreHash] = await Promise.all([
      sha256Hex(parsed.messageBytes),
      computeCoreV1TxHash(parsed),
    ]);
  } else {
    txVersion = "legacy";
    const msgBytes = opts.tx.serializeMessage();
    [msgHash, coreHash] = await Promise.all([
      sha256Hex(msgBytes),
      computeCoreTxHash(opts.tx),
    ]);
  }

  const now = opts.nowMs ?? Date.now();
  const payload: CosignPayload = {
    v: 1,
    txVersion,
    msgHash,
    coreHash,
    userPubkey: opts.userPubkey,
    ...(opts.sponsorPubkey ? { sponsorPubkey: opts.sponsorPubkey } : {}),
    ...(opts.ephemeralKeypairs?.length
      ? {
          ephemeralSecrets: opts.ephemeralKeypairs.map((kp) =>
            Buffer.from(kp.secretKey).toString("base64"),
          ),
        }
      : {}),
    exp: now + (opts.ttlMs ?? DEFAULT_TTL_MS),
  };

  const key = await deriveAesKey(rawCosignSecret());
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );

  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.byteLength);
  return TOKEN_PREFIX + toB64Url(combined);
}

/** Decrypt, authenticate, and validate expiry of a co-sign token. */
export async function openCosignToken(token: string, nowMs?: number): Promise<CosignPayload> {
  if (typeof token !== "string" || !token.startsWith(TOKEN_PREFIX)) {
    throw new CosignError("Invalid co-sign token", 400);
  }
  const combined = fromB64Url(token.slice(TOKEN_PREFIX.length));
  if (combined.byteLength <= IV_BYTES + 16) {
    throw new CosignError("Invalid co-sign token", 400);
  }
  const iv = combined.slice(0, IV_BYTES);
  const ciphertext = combined.slice(IV_BYTES);

  const key = await deriveAesKey(rawCosignSecret());
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  } catch {
    throw new CosignError("Invalid co-sign token", 400);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new CosignError("Invalid co-sign token", 400);
  }

  if (!payload || typeof payload !== "object") {
    throw new CosignError("Invalid co-sign token", 400);
  }
  const p = payload as Partial<CosignPayload>;
  if (
    p.v !== 1 ||
    (p.txVersion !== undefined && p.txVersion !== "legacy" && p.txVersion !== "v1") ||
    typeof p.msgHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(p.msgHash) ||
    (p.coreHash !== undefined && (typeof p.coreHash !== "string" || !/^[0-9a-f]{64}$/.test(p.coreHash))) ||
    typeof p.userPubkey !== "string" ||
    typeof p.exp !== "number"
  ) {
    throw new CosignError("Invalid co-sign token", 400);
  }

  const now = nowMs ?? Date.now();
  if (now > p.exp) {
    throw new CosignError("Transaction expired — please try again", 400);
  }

  return p as CosignPayload;
}

async function cosignV1UserSignedTx(
  raw: Uint8Array,
  payload: CosignPayload,
  loadSponsor?: () => Keypair,
): Promise<{
  signedTx?: undefined;
  signedRaw: Uint8Array;
  signedBase64: string;
  signature: string;
  txVersion: "v1";
}> {
  if (!isV1TransactionBytes(raw)) {
    throw new CosignError("Invalid transaction encoding", 400);
  }
  let parsed: ParsedV1Transaction;
  try {
    parsed = parseV1Transaction(raw);
  } catch {
    throw new CosignError("Invalid transaction encoding", 400);
  }

  // 1. Verify message integrity: exact match, or safe wallet-injected guards
  // (read-only Phantom Lighthouse assertions + capped v1 config) around
  // identical feePayer, blockhash, and core instructions.
  const actualHash = await sha256Hex(parsed.messageBytes);
  if (!timingSafeEqualHex(actualHash, payload.msgHash)) {
    if (!payload.coreHash || !isSafeV1Config(parsed.config)) {
      throw new CosignError("Transaction was modified after build", 400);
    }
    const allIxs = v1ParsedToInstructions(parsed);
    const coreIxs = allIxs.filter((ix) => !isWalletGuardProgram(ix));
    const feePayer = parsed.accountKeys[0];
    const coreSigners = new Set<string>(feePayer ? [feePayer] : []);
    const coreWritables = new Set<string>(feePayer ? [feePayer] : []);
    for (const ix of coreIxs) {
      for (const k of ix.keys) {
        if (k.isSigner) coreSigners.add(k.pubkey.toBase58());
        if (k.isWritable) coreWritables.add(k.pubkey.toBase58());
      }
    }
    const guardIxs = allIxs.filter(isWalletGuardProgram);
    // SIMD-0385 v1 forbids ComputeBudget instructions; only safe Lighthouse guards are allowed.
    if (
      guardIxs.length > MAX_WALLET_GUARD_INSTRUCTIONS ||
      guardIxs.some((ix) => ix.programId.toBase58() !== LIGHTHOUSE_PROGRAM_ID) ||
      !guardIxs.every((ix) => isSafeWalletGuardInstruction(ix, coreSigners, coreWritables))
    ) {
      throw new CosignError("Transaction was modified after build", 400);
    }
    const actualCoreHash = await computeCoreV1TxHash(parsed);
    if (!timingSafeEqualHex(actualCoreHash, payload.coreHash)) {
      throw new CosignError("Transaction was modified after build", 400);
    }
  }

  // 2. Verify the user's wallet signature is present and cryptographically valid.
  let userPk: PublicKey;
  try {
    userPk = new PublicKey(payload.userPubkey);
  } catch {
    throw new CosignError("Invalid co-sign token", 400);
  }
  const requiredSigners = parsed.accountKeys.slice(0, parsed.numRequiredSignatures);
  const userIdx = requiredSigners.indexOf(userPk.toBase58());
  const userSig = userIdx >= 0 ? parsed.signatures[userIdx] : undefined;
  if (
    !userSig ||
    userSig.length !== 64 ||
    userSig.every((b) => b === 0) ||
    !nacl.sign.detached.verify(parsed.messageBytes, userSig, userPk.toBytes())
  ) {
    throw new CosignError("Missing or invalid wallet signature", 400);
  }

  // 3. Add authorized server signatures.
  const serverSigners: Keypair[] = [];
  if (payload.sponsorPubkey) {
    const sponsor = (loadSponsor ?? loadDevWallet)();
    if (sponsor.publicKey.toBase58() !== payload.sponsorPubkey) {
      throw new CosignError("Sponsor wallet mismatch", 503);
    }
    serverSigners.push(sponsor);
  }
  for (const secretB64 of payload.ephemeralSecrets ?? []) {
    let kp: Keypair;
    try {
      kp = Keypair.fromSecretKey(Uint8Array.from(Buffer.from(secretB64, "base64")));
    } catch {
      throw new CosignError("Invalid co-sign token", 400);
    }
    serverSigners.push(kp);
  }

  let signedRaw: Uint8Array;
  try {
    signedRaw = partialSignV1Transaction(raw, serverSigners);
  } catch {
    throw new CosignError("Transaction is missing required signatures", 400);
  }

  // 4. Verify all required signatures are present and valid.
  if (!verifyV1TransactionSignatures(signedRaw)) {
    throw new CosignError("Transaction is missing required signatures", 400);
  }

  const firstSig = signedRaw.subarray(parsed.messageBytes.length, parsed.messageBytes.length + 64);
  if (firstSig.length !== 64) {
    throw new CosignError("Missing transaction signature", 500);
  }

  return {
    signedRaw,
    signedBase64: Buffer.from(signedRaw).toString("base64"),
    signature: bs58.encode(firstSig),
    txVersion: "v1",
  };
}

/**
 * Verify a user-signed transaction (legacy or Solana v1 SIMD-0385) against its
 * sealed co-sign token, add the authorized server signatures (sponsor +
 * ephemeral keypairs), and return the fully signed transaction ready for broadcast.
 */
export async function cosignUserSignedTx(opts: {
  txBase64: string;
  cosignToken: string;
  loadSponsor?: () => Keypair;
  nowMs?: number;
}): Promise<{
  signedTx?: Transaction;
  signedRaw: Uint8Array;
  signedBase64: string;
  signature: string;
  txVersion: CosignTxVersion;
}> {
  const payload = await openCosignToken(opts.cosignToken, opts.nowMs);
  const expectedVersion: CosignTxVersion = payload.txVersion ?? "legacy";
  const rawBytes = Uint8Array.from(Buffer.from(opts.txBase64, "base64"));

  if (expectedVersion === "v1") {
    return cosignV1UserSignedTx(rawBytes, payload, opts.loadSponsor);
  }

  if (isV1TransactionBytes(rawBytes)) {
    throw new CosignError("Invalid transaction encoding", 400);
  }

  let tx: Transaction;
  try {
    tx = Transaction.from(rawBytes);
  } catch {
    throw new CosignError("Invalid transaction encoding", 400);
  }

  // 1. Verify message integrity: exact match, or safe wallet-injected guards
  // (Phantom Lighthouse read-only assertions / capped ComputeBudget) around
  // identical feePayer, blockhash, and core instructions.
  const msgBytes = tx.serializeMessage();
  const actualHash = await sha256Hex(msgBytes);
  if (!timingSafeEqualHex(actualHash, payload.msgHash)) {
    if (!payload.coreHash) {
      throw new CosignError("Transaction was modified after build", 400);
    }
    const coreIxs = tx.instructions.filter((ix) => !isWalletGuardProgram(ix));
    const coreSigners = new Set<string>(tx.feePayer ? [tx.feePayer.toBase58()] : []);
    const coreWritables = new Set<string>(tx.feePayer ? [tx.feePayer.toBase58()] : []);
    for (const ix of coreIxs) {
      for (const k of ix.keys) {
        if (k.isSigner) coreSigners.add(k.pubkey.toBase58());
        if (k.isWritable) coreWritables.add(k.pubkey.toBase58());
      }
    }
    const guardIxs = tx.instructions.filter(isWalletGuardProgram);
    if (
      guardIxs.length > MAX_WALLET_GUARD_INSTRUCTIONS ||
      !guardIxs.every((ix) => isSafeWalletGuardInstruction(ix, coreSigners, coreWritables))
    ) {
      throw new CosignError("Transaction was modified after build", 400);
    }
    const actualCoreHash = await computeCoreTxHash(tx);
    if (!timingSafeEqualHex(actualCoreHash, payload.coreHash)) {
      throw new CosignError("Transaction was modified after build", 400);
    }
  }

  // 2. Verify the user's wallet signature is present and cryptographically valid.
  let userPk: PublicKey;
  try {
    userPk = new PublicKey(payload.userPubkey);
  } catch {
    throw new CosignError("Invalid co-sign token", 400);
  }
  const userSig = tx.signatures.find((s) => s.publicKey.equals(userPk))?.signature;
  if (
    !userSig ||
    userSig.length !== 64 ||
    userSig.every((b) => b === 0) ||
    !nacl.sign.detached.verify(msgBytes, userSig, userPk.toBytes())
  ) {
    throw new CosignError("Missing or invalid wallet signature", 400);
  }

  // 3. Add authorized server signatures.
  if (payload.sponsorPubkey) {
    const sponsor = (opts.loadSponsor ?? loadDevWallet)();
    if (sponsor.publicKey.toBase58() !== payload.sponsorPubkey) {
      throw new CosignError("Sponsor wallet mismatch", 503);
    }
    tx.partialSign(sponsor);
  }
  for (const secretB64 of payload.ephemeralSecrets ?? []) {
    let kp: Keypair;
    try {
      kp = Keypair.fromSecretKey(Uint8Array.from(Buffer.from(secretB64, "base64")));
    } catch {
      throw new CosignError("Invalid co-sign token", 400);
    }
    tx.partialSign(kp);
  }

  // 4. Verify all required signatures are present and valid.
  if (!tx.verifySignatures(true)) {
    throw new CosignError("Transaction is missing required signatures", 400);
  }

  const raw = tx.serialize({ requireAllSignatures: true, verifySignatures: true });
  const firstSig = tx.signatures[0]?.signature;
  if (!firstSig) throw new CosignError("Missing transaction signature", 500);

  return {
    signedTx: tx,
    signedRaw: Uint8Array.from(raw),
    signedBase64: Buffer.from(raw).toString("base64"),
    signature: bs58.encode(firstSig),
    txVersion: "legacy",
  };
}
