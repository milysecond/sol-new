import { NextRequest, NextResponse } from "next/server";
import { ClaimBuildError, loadOverview } from "@/lib/claim-fees-server";
import { CLAIM_LOAD_ERROR, redactRpcError } from "@/lib/redact-error";

export const dynamic = "force-dynamic";

/**
 * GET /api/claim-fees — pools, vault balance, members, pending proposals.
 * Optional ?squad=<Squads v4 multisig or vault address> shows that Squads vault's
 * claimable fees instead of sol.new's. Optional ?member=<wallet> helps find the
 * multisig behind a vault address.
 */
export async function GET(req: NextRequest) {
  const squad = req.nextUrl.searchParams.get("squad");
  const member = req.nextUrl.searchParams.get("member");
  try {
    const data = await loadOverview(squad, member);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ClaimBuildError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[claim-fees] load failed:", redactRpcError(e, "unknown"));
    return NextResponse.json({ error: CLAIM_LOAD_ERROR }, { status: 502 });
  }
}
