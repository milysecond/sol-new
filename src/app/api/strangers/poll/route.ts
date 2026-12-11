/**
 * GET /api/strangers/poll?afterId=&afterSignalId=
 * Heartbeat + match state, new messages/signals, typing and online count.
 * Without session headers it only returns the online count (landing screen).
 */
import { NextRequest } from "next/server";
import { ensureStrangersTables, onlineCount, poll } from "@/lib/strangers/core";
import { credsFrom, handle, limit, ok, strangersDb } from "@/lib/strangers/http";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handle(async () => {
    const creds = credsFrom(req);
    if (!creds.sessionId || !creds.sessionToken) {
      await limit(req, "count", 30);
      await ensureStrangersTables(strangersDb);
      return ok({ state: "idle", onlineCount: await onlineCount(strangersDb, Date.now()) });
    }
    const sp = req.nextUrl.searchParams;
    const r = await poll(strangersDb, { ...creds, afterId: sp.get("afterId"), afterSignalId: sp.get("afterSignalId") });
    return ok(r);
  });
}
