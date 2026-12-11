/**
 * GET /api/create/vanity                     → categories with available counts
 * GET /api/create/vanity?category=SZN&q=abc  → available PUBLIC keys in that category
 * Secrets never leave the server. Addresses ending in popular project names
 * (pump, bonk, …) are never listed.
 */
import { NextRequest, NextResponse } from "next/server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { listCategories, listVanityCategory } from "@/lib/create-token/vanity";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([{ key: `create:vanity:ip:${ip}`, limit: 90, windowSec: 600 }]);
    if (over) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  } catch {
    /* listing is read-only; continue */
  }
  const sp = req.nextUrl.searchParams;
  try {
    const categories = await listCategories();
    const category = sp.get("category");
    if (!category) {
      return NextResponse.json(
        { ok: true, categories, available: categories.reduce((n, c) => n + c.available, 0) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const data = await listVanityCategory(category, Number(sp.get("limit") || 30), sp.get("q") || "");
    return NextResponse.json({ ok: true, categories, ...data }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not load addresses" }, { status: 503 });
  }
}
