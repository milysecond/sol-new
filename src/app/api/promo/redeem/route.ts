import { NextRequest, NextResponse } from "next/server";
import { initDb, redeemPromoCode } from "@/lib/db";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Brute-force protection (audit M-2): 10/min, 50/hr per IP. Fails closed.
  const limited = await enforceRateLimits(
    [ipRule(req.headers, "promo-redeem", 10, 60), ipRule(req.headers, "promo-redeem", 50, 3600)],
    { failClosed: true },
  );
  if (limited) return limited;
  let body: { code?: string; wallet?: string; kind?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { code, wallet, kind } = body;
  if (
    typeof code !== "string" || typeof wallet !== "string" || typeof kind !== "string" ||
    !code || !wallet || !kind || code.length > 64 || wallet.length > 64 || kind.length > 64
  ) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }
  await initDb();
  const ok = await redeemPromoCode(code, wallet, kind);
  if (!ok) return NextResponse.json({ error: "Invalid or expired code" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
