import { NextRequest, NextResponse } from "next/server";
import { initDb, getRecentTokens, countTokens } from "@/lib/db";
import { redactRpcError } from "@/lib/redact-error";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 60;

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const limitRaw = parseInt(searchParams.get("limit") || String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT;
    const limit = Math.min(Math.max(1, limitRaw), MAX_LIMIT);
    const offset = (page - 1) * limit;
    const networkParam = searchParams.get("network");
    const network = networkParam === "mainnet" || networkParam === "devnet" ? networkParam : null;

    await initDb();
    const [tokens, total] = await Promise.all([
      getRecentTokens(limit, offset, network),
      countTokens(network),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return NextResponse.json(
      { tokens, page, limit, total, totalPages, hasMore: page < totalPages },
      { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } }
    );
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
