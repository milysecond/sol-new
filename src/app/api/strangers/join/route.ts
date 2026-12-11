/** POST /api/strangers/join — register/refresh a tab session and queue (or pair) it. */
import { NextRequest } from "next/server";
import { join } from "@/lib/strangers/core";
import { credsFrom, handle, jsonBody, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "join", 40, 20, creds);
    const body = await jsonBody(req);
    const r = await join(strangersDb, { ...creds, mode: body.mode, interests: body.interests });
    return ok(r);
  });
}
