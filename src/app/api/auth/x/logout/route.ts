import { NextResponse } from "next/server";
import { cookieOptions, X_SESSION_COOKIE } from "@/lib/x-gifts-crypto";

export const dynamic = "force-dynamic";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(X_SESSION_COOKIE, "", cookieOptions(0));
  return res;
}
