/**
 * GET /api/create/vanity → available vanity categories (label + count only).
 * Individual addresses are never listed: the user picks a style and the server
 * claims the next address in it at build time. Styles ending in popular project
 * names (pump, bonk, …) are never offered.
 */
import { NextRequest, NextResponse } from "next/server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { listCategories } from "@/lib/create-token/vanity";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([{ key: `create:vanity:ip:${ip}`, limit: 90, windowSec: 600 }]);
    if (over) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  } catch {
    /* listing is read-only; continue */
  }
  try {
    const categories = await listCategories();
    return NextResponse.json(
      { ok: true, categories, available: categories.reduce((n, c) => n + c.available, 0) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ ok: false, error: "Could not load address styles" }, { status: 503 });
  }
}
