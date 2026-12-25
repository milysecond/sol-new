import { NextRequest, NextResponse } from "next/server";
import { ClaimBuildError, buildClaimProposals, buildProposalAction } from "@/lib/claim-fees-server";
import { redactRpcError } from "@/lib/redact-error";

export const dynamic = "force-dynamic";

/**
 * POST /api/claim-fees/build — returns UNSIGNED transactions for the connected
 * multisig member to sign in their own wallet.
 *  { action: "create", creator, pools?: string[], mints?: string[], squad?: string }
 *  { action: "approve" | "execute", member, index, squad?: string }
 * `squad` is an optional Squads v4 multisig (or resolvable vault) address; omitted
 * or blank keeps sol.new's fee multisig. `pools` entries may be row ids
 * ("<pool>:creator" / "<pool>:partner").
 */
export async function POST(req: NextRequest) {
  let body: {
    action?: string;
    creator?: string;
    member?: string;
    index?: number;
    /** Optional per-token filter: DBC pool addresses and/or base mint addresses. Omit both to claim all. */
    pools?: unknown;
    mints?: unknown;
    /** Optional Squads address (multisig or vault). */
    squad?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    if (body.action === "create") {
      return NextResponse.json(
        await buildClaimProposals(String(body.creator || ""), { pools: body.pools, mints: body.mints, squad: body.squad }),
      );
    }
    if (body.action === "approve" || body.action === "execute") {
      return NextResponse.json(
        await buildProposalAction(String(body.member || ""), Number(body.index), body.action, body.squad),
      );
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    if (e instanceof ClaimBuildError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: redactRpcError(e, "Couldn't build transaction") }, { status: 502 });
  }
}
