import { NextResponse } from "next/server";

/**
 * WebAuthn Related Origin Requests allowlist (W3C WebAuthn L3, related origins).
 * Served at https://sol.new/.well-known/webauthn via a rewrite in next.config.ts.
 *
 * Lists the passkey recovery origin(s) allowed to run WebAuthn ceremonies with
 * rpId "sol.new". Keep this list minimal: every origin here can prompt users
 * for their sol.new passkey.
 */
export const dynamic = "force-static";

const RELATED_ORIGINS = ["https://recovery.metasal.xyz"] as const;

const BODY = JSON.stringify({ origins: [...RELATED_ORIGINS] }, null, 2) + "\n";

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=3600",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
};

export function GET() {
  return new NextResponse(BODY, { status: 200, headers: HEADERS });
}

export function HEAD() {
  return new NextResponse(null, { status: 200, headers: HEADERS });
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { ...HEADERS, Allow: "GET, HEAD, OPTIONS" },
  });
}
