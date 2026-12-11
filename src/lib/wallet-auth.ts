/**
 * Wallet-signature auth for API routes (audit Pass 2 H-2 / H-3 / H-5).
 *
 * The client signs a structured message with the wallet's ed25519 key:
 *   sol.new:auth:v1:<action>:<resource>:<wallet>:<timestamp-ms>
 * and sends { wallet, timestamp, signature } (headers or body). The server
 * rebuilds the message for the action/resource it is about to perform and
 * verifies it, with a 5-minute freshness window. Pure — unit tested.
 */
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";

export const WALLET_AUTH_MAX_AGE_MS = 5 * 60 * 1000;
export const WALLET_AUTH_HEADERS = {
  wallet: "x-sol-wallet",
  timestamp: "x-sol-auth-ts",
  signature: "x-sol-auth-sig",
} as const;

export type WalletAuthProof = { wallet: string; timestamp: number; signature: string };

const SAFE_PART = /^[A-Za-z0-9._~-]{1,128}$/;

export function walletAuthMessage(action: string, resource: string, wallet: string, timestamp: number): string {
  return `sol.new:auth:v1:${action}:${resource}:${wallet}:${timestamp}`;
}

export type WalletAuthResult =
  | { ok: true; wallet: string }
  | { ok: false; status: 400 | 401 | 403; error: string };

/**
 * Verify a proof for (action, resource). `expectedWallet`, when given, must
 * match the signer (e.g. raffle creator, POAP recipient).
 */
export function verifyWalletAuth(opts: {
  action: string;
  resource: string;
  proof: Partial<WalletAuthProof> | null | undefined;
  expectedWallet?: string | null;
  nowMs?: number;
}): WalletAuthResult {
  const p = opts.proof;
  const wallet = typeof p?.wallet === "string" ? p.wallet.trim() : "";
  const ts = Number(p?.timestamp);
  const sig = typeof p?.signature === "string" ? p.signature.trim() : "";
  if (!wallet || !sig || !Number.isFinite(ts)) {
    return { ok: false, status: 401, error: "Wallet signature required" };
  }
  if (!SAFE_PART.test(opts.action) || !SAFE_PART.test(opts.resource)) {
    return { ok: false, status: 400, error: "Bad auth scope" };
  }
  const now = opts.nowMs ?? Date.now();
  if (Math.abs(now - ts) > WALLET_AUTH_MAX_AGE_MS) {
    return { ok: false, status: 401, error: "Signature expired — try again" };
  }
  let pub: Uint8Array;
  let sigBytes: Uint8Array;
  try {
    pub = bs58.decode(wallet);
    sigBytes = bs58.decode(sig);
  } catch {
    return { ok: false, status: 401, error: "Bad signature" };
  }
  if (pub.length !== 32 || sigBytes.length !== 64) {
    return { ok: false, status: 401, error: "Bad signature" };
  }
  let valid = false;
  try {
    valid = ed25519.verify(
      sigBytes,
      new TextEncoder().encode(walletAuthMessage(opts.action, opts.resource, wallet, ts)),
      pub,
    );
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, status: 401, error: "Bad signature" };
  if (opts.expectedWallet != null && opts.expectedWallet !== wallet) {
    return { ok: false, status: 403, error: "Signer does not own this resource" };
  }
  return { ok: true, wallet };
}

/** Read a proof from x-sol-* headers, falling back to body.auth. */
export function walletAuthFromRequest(headers: Headers, body?: unknown): Partial<WalletAuthProof> | null {
  const w = headers.get(WALLET_AUTH_HEADERS.wallet);
  const t = headers.get(WALLET_AUTH_HEADERS.timestamp);
  const s = headers.get(WALLET_AUTH_HEADERS.signature);
  if (w && t && s) return { wallet: w, timestamp: Number(t), signature: s };
  const auth = (body as { auth?: Partial<WalletAuthProof> } | null | undefined)?.auth;
  if (auth && typeof auth === "object") return auth;
  return null;
}

/** Sign a proof with a raw 32-byte ed25519 seed (client side; also used in tests). */
export function signWalletAuth(
  action: string,
  resource: string,
  wallet: string,
  seed32: Uint8Array,
  nowMs = Date.now(),
): WalletAuthProof {
  const sig = ed25519.sign(new TextEncoder().encode(walletAuthMessage(action, resource, wallet, nowMs)), seed32);
  return { wallet, timestamp: nowMs, signature: bs58.encode(sig) };
}

export function walletAuthHeaders(proof: WalletAuthProof): Record<string, string> {
  return {
    [WALLET_AUTH_HEADERS.wallet]: proof.wallet,
    [WALLET_AUTH_HEADERS.timestamp]: String(proof.timestamp),
    [WALLET_AUTH_HEADERS.signature]: proof.signature,
  };
}
