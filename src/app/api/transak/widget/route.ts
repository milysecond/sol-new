import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Transak on-ramp is disabled: the partner API key is invalid and the fallback
 * widget URL is rejected by Transak (403 T-INF-002). Return 410 Gone so callers
 * stop using it. Helper code remains in src/lib/transak.ts if it is revived.
 */
function gone() {
  return NextResponse.json(
    { ok: false, error: "Transak on-ramp is no longer available on sol.new." },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET() {
  return gone();
}

export async function POST() {
  return gone();
}
