import { NextRequest, NextResponse } from "next/server";
import { initDb, upsertWalletEmail } from "@/lib/db";
import {
  isValidWalletPubkey,
  magicLinkConfigured,
  sendMagicLinkEmail,
} from "@/lib/magic-link";
import {
  parseEmail,
  resendConfigured,
  subscribeToMailingList,
} from "@/lib/resend";
import { redactRpcError } from "@/lib/redact-error";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Turso-backed limits (audit M-2): 8/hr per IP; plus 3/hr per email once parsed. */
const LIMIT = 8;
const WINDOW_SEC = 60 * 60;

export async function POST(request: NextRequest) {
  if (!resendConfigured()) {
    return NextResponse.json(
      { error: "Email service not configured" },
      { status: 503 }
    );
  }

  const ipLimited = await enforceRateLimits([ipRule(request.headers, "subscribe", LIMIT, WINDOW_SEC)], {
    failClosed: true,
  });
  if (ipLimited) return ipLimited;

  let body: {
    email?: string;
    firstName?: string;
    name?: string;
    product?: boolean;
    launches?: boolean;
    source?: string;
    /** Linked passkey wallet (optional) */
    wallet?: string;
    /** Honeypot — bots fill this; real users leave empty */
    website?: string;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Honeypot: silent success so bots think it worked
  if (body.website && String(body.website).trim()) {
    return NextResponse.json({ ok: true });
  }

  const email = parseEmail(body.email ?? null);
  if (!email) {
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 400 }
    );
  }

  const emailLimited = await enforceRateLimits(
    [{ key: `subscribe:email:${email}`, limit: 3, windowSec: WINDOW_SEC }],
    { failClosed: true },
  );
  if (emailLimited) return emailLimited;

  const firstName =
    (typeof body.firstName === "string" && body.firstName) ||
    (typeof body.name === "string" && body.name) ||
    undefined;

  const wallet =
    typeof body.wallet === "string" && isValidWalletPubkey(body.wallet)
      ? body.wallet
      : null;

  try {
    const result = await subscribeToMailingList({
      email,
      firstName,
      product: body.product !== false,
      launches: body.launches !== false,
      source:
        typeof body.source === "string"
          ? body.source.slice(0, 64)
          : "web",
      // Magic link email covers the welcome CTA when a wallet is linked
      sendWelcome: !wallet,
    });

    let magicLinkSent = false;
    if (wallet && magicLinkConfigured()) {
      try {
        await initDb();
        await upsertWalletEmail({
          email,
          wallet,
          verified: false,
        });
        await sendMagicLinkEmail({
          email,
          wallet,
          purpose: "link",
        });
        magicLinkSent = true;
      } catch (e) {
        console.warn("[subscribe] magic link:", e);
      }
    }

    return NextResponse.json({
      ok: true,
      email,
      created: result.created,
      alreadySubscribed: result.alreadySubscribed,
      magicLinkSent,
      wallet: wallet || undefined,
      message: magicLinkSent
        ? "You’re in. Check your inbox for a magic link to open this wallet."
        : result.alreadySubscribed
          ? "You’re already on the list."
          : "You’re in. Check your inbox for a welcome note.",
    });
  } catch (e) {
    console.error("[subscribe]", e);
    const msg = redactRpcError(e, "Subscribe failed");
    // Resend duplicate email is still success for the user
    if (/already|exist/i.test(msg)) {
      return NextResponse.json({
        ok: true,
        email,
        alreadySubscribed: true,
        message: "You’re already on the list.",
      });
    }
    return NextResponse.json(
      { error: "Couldn’t subscribe right now. Try again." },
      { status: 502 }
    );
  }
}
