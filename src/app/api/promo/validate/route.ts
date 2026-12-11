import { NextRequest, NextResponse } from "next/server";
import { initDb, validatePromoCode } from "@/lib/db";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // Brute-force protection (audit M-2): 20/min, 100/hr per IP. Fails closed.
  const limited = await enforceRateLimits(
    [ipRule(req.headers, "promo-validate", 20, 60), ipRule(req.headers, "promo-validate", 100, 3600)],
    { failClosed: true },
  );
  if (limited) return limited;
  const code = req.nextUrl.searchParams.get("code");
  if (!code || code.length > 64) return NextResponse.json({ valid: false });
  await initDb();
  const result = await validatePromoCode(code);
  return NextResponse.json(result);
}
