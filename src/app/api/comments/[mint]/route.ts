import { NextRequest, NextResponse } from "next/server";
import { getComments } from "@/lib/db";

export async function GET(req: NextRequest, { params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  const before = req.nextUrl.searchParams.get("before") ?? undefined;
  const comments = await getComments(mint, 50, before);
  return NextResponse.json({ comments });
}
