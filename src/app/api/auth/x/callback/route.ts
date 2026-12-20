import { NextRequest, NextResponse } from "next/server";
import { envVar } from "@/lib/env-var";
import {
  cookieOptions,
  createXSessionToken,
  sessionSecretConfigured,
  xOAuthConfigured,
  X_SESSION_COOKIE,
  X_SESSION_TTL_SEC,
  X_STATE_COOKIE,
} from "@/lib/x-gifts-crypto";
import { bindRecipientXIdIfUnset, consumeXOAuthSession } from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

function originFor(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) {
    return `http://${host}`;
  }
  return "https://sol.new";
}

function errorRedirect(origin: string, giftId: string | null, code: string): NextResponse {
  const base = giftId ? `${origin}/gift/x/${encodeURIComponent(giftId)}` : `${origin}/gift/x`;
  const url = new URL(base);
  url.searchParams.set("x_err", code);
  const res = NextResponse.redirect(url.toString(), { status: 302 });
  res.cookies.set(X_STATE_COOKIE, "", cookieOptions(0));
  return res;
}

export async function GET(req: NextRequest) {
  const origin = originFor(req);

  if (!xOAuthConfigured() || !sessionSecretConfigured()) {
    return errorRedirect(origin, null, "not_configured");
  }

  const sp = req.nextUrl.searchParams;
  const oauthError = sp.get("error");
  const code = (sp.get("code") || "").trim();
  const state = (sp.get("state") || "").trim();
  const cookieState = (req.cookies.get(X_STATE_COOKIE)?.value || "").trim();

  if (oauthError) {
    return errorRedirect(origin, null, "cancelled");
  }
  if (!code || !state || !cookieState || state !== cookieState) {
    return errorRedirect(origin, null, "invalid_state");
  }

  // Atomically consume single-use state row in Turso
  const session = await consumeXOAuthSession(state);
  if (!session) {
    return errorRedirect(origin, null, "expired_state");
  }

  const clientId = envVar("X_CLIENT_ID")!;
  const clientSecret = envVar("X_CLIENT_SECRET")!;
  const redirectUri = `${origin}/api/auth/x/callback`;

  try {
    const basic = btoa(`${clientId}:${clientSecret}`);
    const tokenRes = await fetch("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code_verifier: session.codeVerifier,
      }).toString(),
    });

    if (!tokenRes.ok) {
      return errorRedirect(origin, session.giftId, "token_exchange_failed");
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    const accessToken = tokenJson.access_token;
    if (!accessToken) {
      return errorRedirect(origin, session.giftId, "token_missing");
    }

    // Fetch authenticated X identity, then discard access token immediately
    const meRes = await fetch("https://api.x.com/2/users/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!meRes.ok) {
      return errorRedirect(origin, session.giftId, "profile_fetch_failed");
    }

    const meJson = (await meRes.json()) as {
      data?: { id?: string; username?: string };
    };
    const xId = meJson.data?.id?.trim();
    const username = meJson.data?.username?.trim().toLowerCase();
    if (!xId || !username) {
      return errorRedirect(origin, session.giftId, "profile_missing");
    }

    // Bind recipient_x_id on first verified login if this gift matches their handle
    if (session.giftId) {
      try {
        await bindRecipientXIdIfUnset(session.giftId, username, xId);
      } catch {
        /* non-fatal; also bound atomically on claim */
      }
    }

    const sessionToken = await createXSessionToken({ xId, username });
    const dest = session.giftId
      ? `${origin}/gift/x/${encodeURIComponent(session.giftId)}`
      : `${origin}/gift/x`;
    const res = NextResponse.redirect(dest, { status: 302 });
    res.cookies.set(X_SESSION_COOKIE, sessionToken, cookieOptions(X_SESSION_TTL_SEC));
    res.cookies.set(X_STATE_COOKIE, "", cookieOptions(0));
    return res;
  } catch {
    return errorRedirect(origin, session.giftId, "oauth_error");
  }
}
