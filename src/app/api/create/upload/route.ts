/**
 * POST /api/create/upload — token image → Irys (signed by the dev wallet).
 * multipart field "image": PNG / JPEG / GIF / WebP, under ~98 KB (the page
 * downsizes larger stills before upload).
 */
import { NextRequest, NextResponse } from "next/server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { IRYS_MAX_BYTES, IrysBalanceError, uploadToIrys } from "@/lib/create-token/irys";
import { alertOncePerHour } from "@/lib/create-token/alerts";

const TYPES: Record<string, (b: Uint8Array) => boolean> = {
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/gif": (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46,
  "image/webp": (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45,
};

export async function POST(req: NextRequest) {
  if (!devWalletConfigured()) {
    return NextResponse.json({ error: "Token creation is not configured yet" }, { status: 503 });
  }
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `create:upload:ip:${ip}`, limit: 15, windowSec: 3600 },
      { key: `create:upload:ip:${ip}`, limit: 40, windowSec: 86_400 },
      { key: "create:upload:global", limit: 400, windowSec: 86_400 },
    ]);
    if (over) return NextResponse.json({ error: "Too many uploads — try again later" }, { status: 429 });
  } catch {
    return NextResponse.json({ error: "Uploads temporarily unavailable" }, { status: 503 });
  }

  let file: File | null = null;
  try {
    file = (await req.formData()).get("image") as File | null;
  } catch {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }
  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json({ error: "No image" }, { status: 400 });
  }
  if (file.size > IRYS_MAX_BYTES) {
    return NextResponse.json({ error: `Image must be under ${Math.floor(IRYS_MAX_BYTES / 1024)} KB` }, { status: 413 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = TYPES[file.type];
  if (!check || !check(bytes)) {
    return NextResponse.json({ error: "Use a PNG, JPG, GIF or WebP image" }, { status: 400 });
  }

  try {
    const { url } = await uploadToIrys(bytes, file.type, loadDevWallet().secretKey);
    return NextResponse.json({ url, contentType: file.type });
  } catch (e) {
    if (e instanceof IrysBalanceError) {
      void alertOncePerHour("create_irys_empty", "Irys balance empty — /create uploads failing", {
        wallet: loadDevWallet().publicKey.toBase58(),
      });
      return NextResponse.json({ error: "Token storage is being topped up. Try again shortly." }, { status: 503 });
    }
    return NextResponse.json({ error: "Image upload failed. Try again." }, { status: 502 });
  }
}
