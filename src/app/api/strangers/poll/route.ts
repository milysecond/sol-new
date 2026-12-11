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
    // Authenticated polls write (heartbeat), so cap them (audit M-8). Normal
    // 1s (chatting) polling is ~60/min; 120/session and 300/IP leave headroom.
    await limit(req, "poll", 300, 120, creds);
    const sp = req.nextUrl.searchParams;
    const r = await poll(strangersDb, { ...creds, afterId: sp.get("afterId"), afterSignalId: sp.get("afterSignalId") });
    return ok(r);
  });
}
