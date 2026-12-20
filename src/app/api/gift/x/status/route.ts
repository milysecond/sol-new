import { NextResponse } from "next/server";
import { escrowKeyConfigured, xOAuthConfigured } from "@/lib/x-gifts-crypto";

export const dynamic = "force-dynamic";

export async function GET() {
  const oauthConfigured = xOAuthConfigured();
  const escrowConfigured = escrowKeyConfigured();
  return NextResponse.json({
    ok: true,
    configured: oauthConfigured && escrowConfigured,
    oauthConfigured,
    escrowConfigured,
  });
}
