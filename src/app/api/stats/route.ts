import { NextResponse } from "next/server";
import { initDb, getStats } from "@/lib/db";
import { redactRpcError } from "@/lib/redact-error";

export async function GET() {
  try {
    await initDb();
    const stats = await getStats();
    return NextResponse.json(stats);
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
