import { NextRequest, NextResponse } from "next/server";
import {
  getWalletEmail,
  initDb,
  upsertWalletEmail,
} from "@/lib/db";
import {
  isValidWalletPubkey,
  magicLinkConfigured,
  sendMagicLinkEmail,
  verifyMagicLink,
  type MagicLinkPurpose,
} from "@/lib/magic-link";
import { parseEmail, resendConfigured } from "@/lib/resend";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

/** Same response whether or not a link was sent, so emails can't be enumerated (audit M-1). */
const SENT_MESSAGE = "If that email is linked to a sol.new wallet, a magic link is on its way.";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — verify a magic token (does not consume it). */
export async function GET(request: NextRequest) {
  if (!magicLinkConfigured()) {
    return NextResponse.json(
      { error: "Magic links not configured" },
      { status: 503 }
    );
  }
  const token =
    request.nextUrl.searchParams.get("t") ||
    request.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.json({ error: "token required" }, { status: 400 });
  }
  const claims = await verifyMagicLink(token);
  if (!claims) {
    return NextResponse.json(
      { error: "Invalid or expired link" },
      { status: 400 }
    );
  }
  return NextResponse.json({
    ok: true,
    email: claims.email,
    wallet: claims.wallet,
    purpose: claims.purpose,
  });
}

/**
 * POST — send a magic link email tied to a passkey wallet.
 * Body: { email, wallet?, purpose?: 'link'|'open' }
 * If wallet omitted, looks up a previously linked wallet for that email.
 * Credential IDs are never accepted, looked up, or put in the link (audit C1);
 * /magic finds the passkey by wallet address on the device instead.
 */
export async function POST(request: NextRequest) {
  if (!resendConfigured() || !magicLinkConfigured()) {
    return NextResponse.json(
      { error: "Email service not configured" },
      { status: 503 }
    );
  }

  // Turso-backed per-IP limit (audit M-2). Fails closed: this sends email.
  const ipLimited = await enforceRateLimits([ipRule(request.headers, "magic-link", 6, 3600)], {
    failClosed: true,
  });
  if (ipLimited) return ipLimited;

  let body: {
    email?: string;
    wallet?: string;
    purpose?: MagicLinkPurpose;
    website?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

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

  // Per-email limit so one inbox can't be flooded from many IPs (audit M-1).
  const emailLimited = await enforceRateLimits(
    [{ key: `magic-link:email:${email}`, limit: 3, windowSec: 3600 }],
    { failClosed: true },
  );
  if (emailLimited) return emailLimited;

  await initDb();

  let wallet =
    typeof body.wallet === "string" && isValidWalletPubkey(body.wallet)
      ? body.wallet
      : null;

  const purpose: MagicLinkPurpose =
    body.purpose === "open" ? "open" : wallet ? "link" : "open";

  if (!wallet) {
    // Only a verified binding can be "opened" by email alone. No binding → same
    // response as success, so callers can't learn which emails are linked.
    const linked = await getWalletEmail(email);
    if (!linked?.wallet || !linked.verified) {
      return NextResponse.json({ ok: true, message: SENT_MESSAGE });
    }
    wallet = linked.wallet;
  } else {
    // Pending association until passkey proof on /magic. Never replaces a
    // verified binding (enforced in upsertWalletEmail).
    await upsertWalletEmail({
      email,
      wallet,
      verified: false,
    });
  }

  try {
    await sendMagicLinkEmail({
      email,
      wallet,
      purpose,
    });
  } catch (e) {
    console.error("[magic-link] send", e);
    return NextResponse.json(
      { error: "Couldn’t send the magic link. Try again." },
      { status: 502 }
    );
  }

  // Never echo the linked wallet to an unauthenticated caller (audit M-1).
  return NextResponse.json({ ok: true, message: SENT_MESSAGE });
}
