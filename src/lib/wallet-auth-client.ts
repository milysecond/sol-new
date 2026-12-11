"use client";
/**
 * Browser helper: sign a wallet-auth proof (see wallet-auth.ts) with the
 * connected wallet — an injected wallet's signMessage when that wallet is the
 * one connected, otherwise the Face ID passkey wallet. One prompt per call.
 */
import bs58 from "bs58";
import { getPasskeyKeypair } from "@/lib/passkey-wallet";
import { signWalletAuth, walletAuthMessage, type WalletAuthProof } from "@/lib/wallet-auth";

type MessageSigner = {
  publicKey?: { toBase58(): string } | null;
  signMessage?: (msg: Uint8Array, display?: string) => Promise<{ signature: Uint8Array } | Uint8Array>;
};

function injectedSignerFor(wallet: string): MessageSigner | null {
  if (typeof window === "undefined") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  for (const p of [w.phantom?.solana, w.solflare, w.backpack, w.solana] as MessageSigner[]) {
    if (p?.signMessage && p.publicKey?.toBase58() === wallet) return p;
  }
  return null;
}

export async function signWalletAuthWithPasskey(
  action: string,
  resource: string,
  wallet: string,
): Promise<WalletAuthProof> {
  const injected = injectedSignerFor(wallet);
  if (injected?.signMessage) {
    const timestamp = Date.now();
    const msg = new TextEncoder().encode(walletAuthMessage(action, resource, wallet, timestamp));
    const out = await injected.signMessage(msg, "utf8");
    const sig = out instanceof Uint8Array ? out : out.signature;
    return { wallet, timestamp, signature: bs58.encode(sig) };
  }
  const { keypair } = await getPasskeyKeypair(wallet);
  return signWalletAuth(action, resource, keypair.publicKey.toBase58(), keypair.secretKey.slice(0, 32));
}
