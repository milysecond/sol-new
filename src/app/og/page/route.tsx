import type { NextRequest } from "next/server";
import { brandOgImage, featureOgImage } from "@/lib/og";
import { PAGE_OG_CARDS } from "@/lib/page-og-cards";

export const runtime = "nodejs";

/**
 * Shared per-page OG image: /og/page?path=/quantum
 * Only paths registered in PAGE_OG_CARDS get a card; anything else gets the
 * default brand card (no free-text rendering).
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("path") || "";
  const path = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  const card = PAGE_OG_CARDS[path];
  const res = card
    ? await featureOgImage({ ...card, path: "sol.new" + path })
    : await brandOgImage();
  res.headers.set(
    "Cache-Control",
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
  );
  return res;
}
