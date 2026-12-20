import { NextRequest, NextResponse } from "next/server";
import { TtlCache } from "@/lib/ttl-cache";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { fetchXProfile, parseLookupHandle, type XLookupResult } from "@/lib/x-handle-lookup";

export const dynamic = "force-dynamic";

const FIVE_MIN_MS = 5 * 60 * 1000;
const cache = new TtlCache<XLookupResult>(FIVE_MIN_MS, 2000);

/**
 * GET /api/gift/x/lookup?handle=<handle>
 * Live public X profile lookup for the @handle gift field.
 * Never blocks gift creation: upstream failures return { status: "unavailable" }.
 */
export async function GET(req: NextRequest) {
  const handle = parseLookupHandle(req.nextUrl.searchParams.get("handle"));
  if (!handle) {
    return NextResponse.json(
      { ok: false, status: "invalid", error: "Enter a valid X handle (1–15 letters, numbers, or underscores)" },
      { status: 400 },
    );
  }

  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `x-lookup:ip:${ip}`, limit: 60, windowSec: 60 },
      { key: "x-lookup:global", limit: 1200, windowSec: 60 },
    ]);
    if (over) {
      return NextResponse.json(
        { ok: true, status: "unavailable", handle },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }
  } catch {
    /* rate-limit store down: still serve lookup */
  }

  const result = await cache.get(handle, async () => {
    const r = await fetchXProfile(handle);
    // Don't cache transient upstream failures.
    if (r.status === "unavailable") throw Object.assign(new Error("unavailable"), { result: r });
    return r;
  }).catch((e: unknown) => {
    const r = (e as { result?: XLookupResult } | null)?.result;
    return r ?? ({ status: "unavailable", handle } as XLookupResult);
  });

  const cacheable = result.status !== "unavailable";
  return NextResponse.json(
    result.status === "found"
      ? { ok: true, status: "found", handle, profile: result.profile }
      : { ok: true, status: result.status, handle },
    {
      headers: {
        "Cache-Control": cacheable
          ? "public, max-age=60, s-maxage=300, stale-while-revalidate=600"
          : "no-store",
      },
    },
  );
}
