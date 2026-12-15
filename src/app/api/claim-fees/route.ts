import { NextResponse } from "next/server";
import { loadOverview } from "@/lib/claim-fees-server";
import { redactRpcError } from "@/lib/redact-error";

export const dynamic = "force-dynamic";

/** GET /api/claim-fees — pools (both configs), vault balance, members, pending proposals. */
export async function GET() {
  try {
    const data = await loadOverview();
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e, "Couldn't load claim data") }, { status: 502 });
  }
}
