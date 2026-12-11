/**
 * sol.new dev wallet (devWk…) — pays /create token rent, Metaplex fee and tx
 * fees, and signs Irys uploads. Server-only. Separate from the gift-claim fee
 * payer (feeUz…). Env: MINT_DEV_KEYPAIR (JSON byte array or bs58).
 */
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";

let cached: Keypair | null = null;

export function devWalletConfigured(): boolean {
  return Boolean(process.env.MINT_DEV_KEYPAIR?.trim());
}

export function loadDevWallet(): Keypair {
  if (cached) return cached;
  const raw = process.env.MINT_DEV_KEYPAIR?.trim();
  if (!raw) throw new Error("MINT_DEV_KEYPAIR not configured");
  cached = raw.startsWith("[")
    ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]))
    : Keypair.fromSecretKey(bs58.decode(raw));
  return cached;
}

/** Refuse to build below this (one create costs ~0.0133 SOL). */
export const DEV_MIN_LAMPORTS = 25_000_000;
/** Telegram alert below this. */
export const DEV_ALERT_LAMPORTS = 200_000_000;
