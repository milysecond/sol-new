/**
 * GET /api/create/vanity?limit=24&q=abc — available pre-ground vanity mint
 * PUBLIC keys for the /create picker. Secrets never leave the server.
 */
import { NextRequest, NextResponse } from "next/server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { listVanity } from "@/lib/create-token/vanity";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([{ key: `create:vanity:ip:${ip}`, limit: 60, windowSec: 600 }]);
    if (over) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  } catch {
    /* listing is read-only; continue */
  }
  const sp = req.nextUrl.searchParams;
  try {
    const data = await listVanity(Number(sp.get("limit") || 24), sp.get("q") || "");
    return NextResponse.json({ ok: true, ...data }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not load addresses" }, { status: 503 });
  }
}
