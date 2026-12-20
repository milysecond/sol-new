import { NextRequest, NextResponse } from "next/server";
import { envVar } from "@/lib/env-var";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import {
  cookieOptions,
  generatePkcePair,
  randomUrlSafeId,
  sessionSecretConfigured,
  xOAuthConfigured,
  X_STATE_COOKIE,
  X_STATE_TTL_SEC,
} from "@/lib/x-gifts-crypto";
import { createXOAuthSession } from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

function callbackUrlFor(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) {
    return `http://${host}/api/auth/x/callback`;
  }
  return "https://sol.new/api/auth/x/callback";
}

export async function GET(req: NextRequest) {
  if (!xOAuthConfigured() || !sessionSecretConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        error: "X sign-in is not configured yet. Please check back shortly.",
      },
      { status: 503 },
    );
  }

  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `x-auth-start:ip:${ip}`, limit: 30, windowSec: 60 },
    ]);
    if (over) {
      return NextResponse.json(
        { ok: false, error: "Too many sign-in attempts — wait a minute" },
        { status: 429 },
      );
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Rate limit store unavailable" },
      { status: 503 },
    );
  }

  const rawGift = (req.nextUrl.searchParams.get("gift") || "").trim();
  const giftId = /^[A-Za-z0-9_-]{6,64}$/.test(rawGift) ? rawGift : null;

  const clientId = envVar("X_CLIENT_ID")!;
  const state = randomUrlSafeId(24);
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const expiresAt = Math.floor(Date.now() / 1000) + X_STATE_TTL_SEC;

  await createXOAuthSession({
    state,
    codeVerifier,
    giftId,
    expiresAt,
  });

  const redirectUri = callbackUrlFor(req);
  const authUrl = new URL("https://x.com/i/oauth2/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  // X API v2 GET /2/users/me requires users.read + tweet.read
  authUrl.searchParams.set("scope", "users.read tweet.read");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const res = NextResponse.redirect(authUrl.toString(), { status: 302 });
  res.cookies.set(X_STATE_COOKIE, state, cookieOptions(X_STATE_TTL_SEC));
  return res;
}
