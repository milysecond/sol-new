import { NextRequest, NextResponse } from "next/server";
import { verifyXSessionToken, X_SESSION_COOKIE } from "@/lib/x-gifts-crypto";
import { listPendingXGiftsForUser } from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = req.cookies.get(X_SESSION_COOKIE)?.value;
  const session = await verifyXSessionToken(token);
  if (!session) {
    return NextResponse.json({ ok: true, user: null, pendingGifts: [] });
  }
  const pendingGifts = await listPendingXGiftsForUser(session.username, session.xId);
  return NextResponse.json({
    ok: true,
    user: { xId: session.xId, username: session.username },
    pendingGifts,
  });
}
