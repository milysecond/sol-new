/**
 * POST /api/create/vanity/reserve — reserve the next pre-ground address in a
 * vanity style for a browser-built launch (Meteora / Genesis / Float).
 * Body: { category }. Returns { reservationId, mint } — the PUBLIC key only.
 * The browser then asks /api/create/vanity/sign to add the mint signature.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { VanityUnavailableError, reserveCategoryVanity } from "@/lib/create-token/vanity";
import { devnetRpcUrl, mainnetRpcUrl } from "@/lib/rpc-server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: "create:vanity:reserve:ip:" + ip, limit: 12, windowSec: 3600 },
      { key: "create:vanity:reserve:ip:" + ip, limit: 40, windowSec: 86_400 },
    ]);
    if (over) return NextResponse.json({ ok: false, error: "Too many address reservations. Try again later." }, { status: 429 });
  } catch {
    return NextResponse.json({ ok: false, error: "Address reservation unavailable. Try again shortly." }, { status: 503 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const category = typeof body?.category === "string" ? body.category.trim() : "";
  if (!category || category.length > 32) {
    return NextResponse.json({ ok: false, error: "Pick an address style." }, { status: 400 });
  }
  const reservationId = "client-" + crypto.randomUUID();
  try {
    const network = body.network === "devnet" ? "devnet" : "mainnet";
    const conn = new Connection(
      network === "devnet" ? devnetRpcUrl() : mainnetRpcUrl(),
      "confirmed",
    );
    const kp = await reserveCategoryVanity(category, reservationId, async (pk) => {
      const info = await conn.getAccountInfo(new PublicKey(pk), "confirmed");
      return info !== null;
    });
    return NextResponse.json(
      { ok: true, reservationId, mint: kp.publicKey.toBase58() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (e instanceof VanityUnavailableError) return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    return NextResponse.json({ ok: false, error: "Could not reserve that address style." }, { status: 500 });
  }
}
