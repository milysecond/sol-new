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
 * The build route seals SHA-256(tx.serializeMessage()), the expected user
 * pubkey, any ephemeral keypair secrets, and a short expiry into an
 * AES-256-GCM token. On submit (/api/tx/cosign), the server verifies:
 *   1. GCM authentication & expiry
 *   2. Exact SHA-256 match of the submitted tx's serialized message bytes
 *   3. Cryptographic validity of the user's Ed25519 signature over that message
 * Only then does it add the sponsor / ephemeral signatures and broadcast.
 */
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { loadDevWallet } from "@/lib/create-token/dev-wallet";

const DERIVE_LABEL = "sol.new/cosign/aes-gcm/v1";
const TOKEN_PREFIX = "v1.";
const DEFAULT_TTL_MS = 180_000; // 3 minutes (blockhash lifetime ~60-90s)
const IV_BYTES = 12;

export class CosignError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CosignError";
    this.status = status;
  }
}

export type CosignPayload = {
  v: 1;
  msgHash: string;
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

/**
 * Seal an unsigned server-built transaction into a short-lived AES-GCM token.
 * The returned token binds the exact message bytes to the user signer and any
 * server signers (sponsor and/or ephemeral keypairs).
 */
export async function sealCosignToken(opts: {
  tx: Transaction;
  userPubkey: string;
  sponsorPubkey?: string;
  ephemeralKeypairs?: Keypair[];
  ttlMs?: number;
  nowMs?: number;
}): Promise<string> {
  const msgBytes = opts.tx.serializeMessage();
  const msgHash = await sha256Hex(msgBytes);
  const now = opts.nowMs ?? Date.now();
  const payload: CosignPayload = {
    v: 1,
    msgHash,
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
    typeof p.msgHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(p.msgHash) ||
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

/**
 * Verify a user-signed transaction against its sealed co-sign token, add the
 * authorized server signatures (sponsor + ephemeral keypairs), and return the
 * fully signed transaction ready for broadcast.
 */
export async function cosignUserSignedTx(opts: {
  txBase64: string;
  cosignToken: string;
  loadSponsor?: () => Keypair;
  nowMs?: number;
}): Promise<{
  signedTx: Transaction;
  signedBase64: string;
  signature: string;
}> {
  const payload = await openCosignToken(opts.cosignToken, opts.nowMs);

  let tx: Transaction;
  try {
    tx = Transaction.from(Buffer.from(opts.txBase64, "base64"));
  } catch {
    throw new CosignError("Invalid transaction encoding", 400);
  }

  // 1. Verify exact message bytes match what the server originally built.
  const msgBytes = tx.serializeMessage();
  const actualHash = await sha256Hex(msgBytes);
  if (!timingSafeEqualHex(actualHash, payload.msgHash)) {
    throw new CosignError("Transaction was modified after build", 400);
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
    signedBase64: Buffer.from(raw).toString("base64"),
    signature: bs58.encode(firstSig),
  };
}
