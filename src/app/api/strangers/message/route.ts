/** POST /api/strangers/message { body } — send a plain-text message to the current stranger. */
import { NextRequest } from "next/server";
import { sendMessage } from "@/lib/strangers/core";
import { credsFrom, handle, jsonBody, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "message", 120, 40, creds);
    const body = await jsonBody(req);
    const r = await sendMessage(strangersDb, { ...creds, body: body.body });
    return ok(r);
  });
}
