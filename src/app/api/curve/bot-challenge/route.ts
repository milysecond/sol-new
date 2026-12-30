import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { issuePowChallenge, turnstileSiteKey } from "@/lib/launch-bot-check";

export const dynamic = "force-dynamic";

/**
 * GET /api/curve/bot-challenge?owner=<pubkey>
 * Public config for the free-launch bot check, plus a signed proof-of-work
 * challenge used only when the Turnstile widget cannot run (iOS app wrapper).
 */
export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  const siteKey = turnstileSiteKey();
  const enabled = Boolean(process.env.TURNSTILE_SECRET && siteKey);
  const ownerParam = req.nextUrl.searchParams.get("owner") || "";
  let owner: string | null = null;
  try {
    owner = new PublicKey(ownerParam).toBase58();
  } catch {
    owner = null;
  }
  if (!enabled || !owner) {
    return NextResponse.json({ ok: true, enabled, siteKey: enabled ? siteKey : null }, { headers });
  }
  const limited = await enforceRateLimits(
    [{ key: `curve:bot-challenge:ip:${clientIpFrom(req.headers)}`, limit: 30, windowSec: 3600 }],
    { message: "Too many requests. Try again later." },
  );
  if (limited) return limited;
  return NextResponse.json({ ok: true, enabled, siteKey, pow: issuePowChallenge(owner) }, { headers });
}
