import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { listSentXGifts } from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sender = (req.nextUrl.searchParams.get("sender") || "").trim();
  if (!sender || sender.length < 32 || sender.length > 64) {
    return NextResponse.json({ ok: false, error: "Valid sender pubkey required" }, { status: 400 });
  }
  try {
    new PublicKey(sender);
  } catch {
    return NextResponse.json({ ok: false, error: "Valid sender pubkey required" }, { status: 400 });
  }
  const gifts = await listSentXGifts(sender);
  return NextResponse.json({ ok: true, gifts });
}
