/** POST /api/strangers/typing { typing } — mark "Stranger is typing…" for the partner. */
import { NextRequest } from "next/server";
import { setTyping } from "@/lib/strangers/core";
import { credsFrom, handle, jsonBody, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "typing", 120, 60, creds);
    const body = await jsonBody(req);
    await setTyping(strangersDb, { ...creds, typing: body.typing });
    return ok({});
  });
}
