/**
 * WhatsApp wallet linking API.
 *
 * GET  /api/whatsapp/link?token=<token> — check link token validity & return masked phone
 * POST /api/whatsapp/link               — bind Solana wallet address (optionally Ed25519 signed) to phone
 */
import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { parseSolanaAddress } from "@/lib/solana-address";
import { maskPhone, sendWhatsAppButtons, whatsappSendConfigured } from "@/lib/whatsapp-api";
import { consumeLinkToken, getLinkToken } from "@/lib/whatsapp-db";
import { shortAddress } from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = (req.nextUrl.searchParams.get("token") || "").trim();
  if (!token || token.length > 128) {
    return NextResponse.json({ ok: false, error: "Missing link token" }, { status: 400 });
  }

  const row = await getLinkToken(token);
  if (!row) {
    return NextResponse.json({ ok: false, error: "Link token not found" }, { status: 404 });
  }
  if (row.usedAt !== null) {
    return NextResponse.json({ ok: false, error: "This link was already used" }, { status: 410 });
  }
  if (row.expiresAt <= Date.now()) {
    return NextResponse.json({ ok: false, error: "This link has expired — send 'link' on WhatsApp for a fresh one" }, { status: 410 });
  }

  return NextResponse.json({
    ok: true,
    maskedPhone: maskPhone(row.phone),
    expiresAt: row.expiresAt,
  });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  const rawWallet = typeof body.walletAddress === "string" ? body.walletAddress.trim() : "";
  const signature = typeof body.signature === "string" ? body.signature.trim() : "";
  const message = typeof body.message === "string" ? body.message : "";

  if (!token || token.length > 128) {
    return NextResponse.json({ ok: false, error: "Missing link token" }, { status: 400 });
  }

  const walletAddress = parseSolanaAddress(rawWallet)?.toBase58() ?? null;
  if (!walletAddress) {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address" }, { status: 400 });
  }

  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(walletAddress);
    if (!PublicKey.isOnCurve(pubkey.toBytes())) {
      return NextResponse.json({ ok: false, error: "Wallet address must be an on-curve Solana key" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid Solana wallet address" }, { status: 400 });
  }

  // If the client provided a passkey/wallet Ed25519 signature, verify it strictly.
  let verified = false;
  if (signature || message) {
    if (!signature || !message || !message.includes(token) || !message.includes(walletAddress)) {
      return NextResponse.json({ ok: false, error: "Invalid wallet signature payload" }, { status: 400 });
    }
    try {
      const sigBytes = bs58.decode(signature);
      const msgBytes = new TextEncoder().encode(message);
      if (sigBytes.length !== 64 || !nacl.sign.detached.verify(msgBytes, sigBytes, pubkey.toBytes())) {
        return NextResponse.json({ ok: false, error: "Wallet signature verification failed" }, { status: 401 });
      }
      verified = true;
    } catch {
      return NextResponse.json({ ok: false, error: "Malformed wallet signature" }, { status: 400 });
    }
  }

  const phone = await consumeLinkToken(token, walletAddress);
  if (!phone) {
    return NextResponse.json(
      { ok: false, error: "Link token is invalid, expired, or already used" },
      { status: 410 },
    );
  }

  if (whatsappSendConfigured()) {
    await sendWhatsAppButtons(
      phone,
      `Your *sol.new* wallet (*${shortAddress(walletAddress)}*) is now linked${verified ? " (verified)" : ""}!\n\nTap *Wallet* to check live balances or *Send Gift* to share SOL, USDC, or NFTs.`,
      [
        { id: "btn_wallet", title: "Wallet" },
        { id: "btn_receive", title: "Receive" },
        { id: "btn_gift", title: "Send Gift" },
      ],
    ).catch(() => {});
  }

  return NextResponse.json({
    ok: true,
    walletAddress,
    maskedPhone: maskPhone(phone),
    verified,
  });
}
