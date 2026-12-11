/** POST /api/strangers/signal { kind, payload } — relay a WebRTC offer/answer/ICE candidate. */
import { NextRequest } from "next/server";
import { sendSignal } from "@/lib/strangers/core";
import { credsFrom, handle, jsonBody, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "signal", 400, 200, creds);
    const body = await jsonBody(req);
    const r = await sendSignal(strangersDb, { ...creds, kind: body.kind, payload: body.payload });
    return ok(r);
  });
}
