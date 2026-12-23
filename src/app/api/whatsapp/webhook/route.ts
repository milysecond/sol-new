/**
 * Meta WhatsApp Cloud API webhook endpoint.
 *
 * GET  /api/whatsapp/webhook — Meta webhook verification challenge
 * POST /api/whatsapp/webhook — Verified inbound message & button callback handler
 */
import { NextRequest, NextResponse } from "next/server";
import {
  constantTimeEqual,
  parseWhatsAppWebhook,
  verifyWhatsAppSignature,
  whatsappAppSecret,
  whatsappVerifyToken,
} from "@/lib/whatsapp-api";
import { markMessageProcessed } from "@/lib/whatsapp-db";
import { handleWhatsAppMessage } from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const verifyToken = whatsappVerifyToken();
  if (!verifyToken) {
    return NextResponse.json(
      { ok: false, error: "WhatsApp webhook verification is not configured" },
      { status: 503 },
    );
  }

  const sp = req.nextUrl.searchParams;
  const mode = sp.get("hub.mode") || "";
  const token = sp.get("hub.verify_token") || "";
  const challenge = sp.get("hub.challenge") || "";

  if (mode === "subscribe" && token && constantTimeEqual(token, verifyToken)) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
}

export async function POST(req: NextRequest) {
  const appSecret = whatsappAppSecret();
  if (!appSecret) {
    return NextResponse.json(
      { ok: false, error: "WhatsApp webhook signing secret is not configured" },
      { status: 503 },
    );
  }

  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-hub-signature-256");
  const valid = await verifyWhatsAppSignature(rawBody, sigHeader, appSecret);
  if (!valid) {
    return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const messages = parseWhatsAppWebhook(payload);
  let processed = 0;

  for (const msg of messages) {
    try {
      const fresh = await markMessageProcessed(msg.messageId, msg.from);
      if (!fresh) continue;
      if (msg.kind === "unsupported") continue;
      await handleWhatsAppMessage(msg);
      processed++;
    } catch (err) {
      // Never fail the webhook with 5xx on a single message error — Meta retries aggressively.
      console.error("[whatsapp/webhook] message error:", err instanceof Error ? err.message : String(err));
    }
  }

  return NextResponse.json({ ok: true, received: messages.length, processed });
}
