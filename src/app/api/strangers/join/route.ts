/** POST /api/strangers/join — register/refresh a tab session and queue (or pair) it. */
import { NextRequest } from "next/server";
import { join } from "@/lib/strangers/core";
import { credsFrom, handle, jsonBody, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "join", 15, 20, creds); // audit M-8: was 40/min per IP
    const body = await jsonBody(req);
    const r = await join(strangersDb, { ...creds, mode: body.mode, interests: body.interests });
    return ok(r);
  });
}
