/** POST /api/strangers/report { reason } — report + disconnect; the pair is never re-matched. */
import { NextRequest } from "next/server";
import { report } from "@/lib/strangers/core";
import { credsFrom, handle, jsonBody, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "report", 20, 10, creds);
    const body = await jsonBody(req);
    await report(strangersDb, { ...creds, reason: body.reason });
    return ok({});
  });
}
