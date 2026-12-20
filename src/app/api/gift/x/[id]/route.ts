import { NextRequest, NextResponse } from "next/server";
import { getXGiftById, toPublicXGift } from "@/lib/x-gifts-db";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const cleanId = (id || "").trim();
  if (!cleanId || cleanId.length > 64) {
    return NextResponse.json({ ok: false, error: "Invalid gift id" }, { status: 400 });
  }
  const row = await getXGiftById(cleanId);
  if (!row) {
    return NextResponse.json({ ok: false, error: "Gift not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, gift: toPublicXGift(row) });
}
