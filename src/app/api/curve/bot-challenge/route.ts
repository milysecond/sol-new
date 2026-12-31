import { NextResponse } from "next/server";
import { turnstileSiteKey } from "@/lib/launch-bot-check";

export const dynamic = "force-dynamic";

/**
 * GET /api/curve/bot-challenge
 * Public config for the launch bot check (Cloudflare Turnstile). Every token
 * launch build requires a Turnstile token; there is no proof-of-work fallback.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const siteKey = turnstileSiteKey();
  const enabled = Boolean(process.env.TURNSTILE_SECRET && siteKey);
  return NextResponse.json({ ok: true, enabled, siteKey: enabled ? siteKey : null }, { headers });
}
