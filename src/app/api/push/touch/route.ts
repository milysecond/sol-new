import { NextRequest, NextResponse } from "next/server";
import { initDb, touchPushSubscription } from "@/lib/db";
import { redactRpcError } from "@/lib/redact-error";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const { endpoint } = (await req.json()) as { endpoint?: string };
    if (!endpoint) return NextResponse.json({ error: "Missing endpoint" }, { status: 400 });
    await initDb();
    await touchPushSubscription(endpoint);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
