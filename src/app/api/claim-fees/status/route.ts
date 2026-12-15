import { NextRequest, NextResponse } from "next/server";
import { claimConnection } from "@/lib/claim-fees-server";
import { redactRpcError } from "@/lib/redact-error";

export const dynamic = "force-dynamic";

/** GET /api/claim-fees/status?sig=… — confirmation status for a signature. */
export async function GET(req: NextRequest) {
  const sig = req.nextUrl.searchParams.get("sig") || "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  try {
    const r = await claimConnection().getSignatureStatuses([sig]);
    const s = r.value[0];
    return NextResponse.json(
      { status: s?.confirmationStatus ?? null, err: s?.err ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e, "Status unavailable") }, { status: 502 });
  }
}
