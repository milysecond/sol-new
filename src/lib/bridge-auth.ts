/**
 * Bridge route auth (audit P2-H3): every read/write of a wallet's Bridge data
 * needs an ed25519 signature from that wallet over
 *   sol.new:auth:v1:<action>:self:<wallet>:<ts>   (5-minute window)
 * sent as x-sol-wallet / x-sol-auth-ts / x-sol-auth-sig headers (or body.auth).
 */
import { NextResponse } from "next/server";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";

export type BridgeAuthAction = "bridge-kyc-get" | "bridge-kyc-post" | "bridge-transfer-get" | "bridge-transfer-post";

export function requireBridgeWallet(
  headers: Headers,
  action: BridgeAuthAction,
  body?: unknown,
  expectedWallet?: string | null,
): { wallet: string } | NextResponse {
  const res = verifyWalletAuth({
    action,
    resource: "self",
    proof: walletAuthFromRequest(headers, body),
    expectedWallet: expectedWallet || undefined,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status, headers: { "Cache-Control": "no-store" } });
  }
  return { wallet: res.wallet };
}
