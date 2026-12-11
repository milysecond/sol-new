/** POST /api/strangers/leave — leave the queue or end the current chat. */
import { NextRequest } from "next/server";
import { leave } from "@/lib/strangers/core";
import { credsFrom, handle, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    await limit(req, "leave", 60, 30, creds);
    await leave(strangersDb, creds);
    return ok({});
  });
}
