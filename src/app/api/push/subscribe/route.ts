import { NextRequest, NextResponse } from "next/server";
import {
  countPushSubscriptionsForWallet,
  deletePushSubscription,
  initDb,
  savePushSubscription,
} from "@/lib/db";
import { redactRpcError } from "@/lib/redact-error";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";
import { isApnsToken, isAllowedPushEndpoint, isPushKey, normalizeTopics } from "@/lib/push-endpoint";
import { isValidPubkey } from "@/lib/token-input";

export const dynamic = "force-dynamic";

/** Max push endpoints bound to one wallet — bounds who can receive its alerts. */
const MAX_SUBS_PER_WALLET = 8;

/**
 * Public Web Push config for the browser / Android TWA.
 * NEXT_PUBLIC_* values are baked in at build time, so when the build didn't
 * have the key the client fetches it here at runtime instead. The VAPID
 * public key is public by design (it is sent to the push service on subscribe).
 */
export async function GET() {
  const vapidPublicKey =
    process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null;
  return NextResponse.json(
    { vapidPublicKey },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Register a Web Push / APNs subscription (audit M-5).
 *
 * The endpoint (or APNs token) is the capability: only the browser/device that
 * owns it knows it. We only store endpoints on known push-service hosts (the
 * server POSTs to them), validate key material, and cap how many endpoints a
 * wallet can fan out to so a stranger can't silently mirror someone's alerts.
 */
export async function POST(req: NextRequest) {
  const limited = await enforceRateLimits([
    ipRule(req.headers, "push-sub", 20, 3600),
  ]);
  if (limited) return limited;
  try {
    let body: {
      type?: string;
      subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
      token?: unknown;
      wallet?: unknown;
      topics?: unknown;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const { type = "web", subscription, token, topics } = body;
    const wallet = typeof body.wallet === "string" && isValidPubkey(body.wallet) ? body.wallet : null;

    let endpoint: string;
    let p256dh: string | null = null;
    let auth: string | null = null;
    if (type === "web") {
      if (!isAllowedPushEndpoint(subscription?.endpoint)) {
        return NextResponse.json({ error: "Invalid push endpoint" }, { status: 400 });
      }
      endpoint = subscription.endpoint;
      const k = subscription.keys;
      if (!isPushKey(k?.p256dh) || !isPushKey(k?.auth, 64)) {
        return NextResponse.json({ error: "Invalid push keys" }, { status: 400 });
      }
      p256dh = k.p256dh;
      auth = k.auth;
    } else if (type === "apns") {
      if (!isApnsToken(token)) return NextResponse.json({ error: "Invalid token" }, { status: 400 });
      endpoint = token;
    } else {
      return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    }

    await initDb();
    if (wallet && (await countPushSubscriptionsForWallet(wallet, endpoint)) >= MAX_SUBS_PER_WALLET) {
      return NextResponse.json({ error: "Too many devices for this wallet" }, { status: 429 });
    }
    // Only overwrite saved topics when the caller explicitly sent them, so a
    // re-subscribe (navbar / prompt) never turns "New token launches" back on
    // after the user switched it off in settings.
    const topicsProvided = typeof topics === "string";
    await savePushSubscription({
      endpoint,
      p256dh,
      auth,
      type,
      wallet,
      topics: normalizeTopics(topics),
      overwriteTopics: topicsProvided,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}

/** Unsubscribe. Requires the exact endpoint (the capability); rate-limited. */
export async function DELETE(req: NextRequest) {
  const limited = await enforceRateLimits([ipRule(req.headers, "push-unsub", 20, 3600)]);
  if (limited) return limited;
  try {
    const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
    if (!isAllowedPushEndpoint(endpoint) && !isApnsToken(endpoint)) {
      return NextResponse.json({ error: "Missing endpoint" }, { status: 400 });
    }
    await initDb();
    await deletePushSubscription(endpoint);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
