import { NextRequest, NextResponse } from "next/server";
import { loadReceipt } from "@/lib/receipt-server";

export async function GET(request: NextRequest) {
  const signature = request.nextUrl.searchParams.get("signature");
  const result = await loadReceipt(signature);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result.data, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=300",
    },
  });
}
