import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { initDb, saveImageRef } from "@/lib/db";
import { notifyEvent } from "@/lib/notify";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";

const RATE_LIMIT = 3;
const WINDOW_MS = 60_000;
const MAX_FILE_SIZE = 5 * 1024 * 1024;

// SVG disallowed: can carry executable script when opened top-level.
const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** Turso-backed per-IP limit (audit M-2); fails closed on a store error. */
async function isRateLimited(ip: string): Promise<boolean> {
  try {
    return Boolean(await hitRateLimits([{ key: `upload-image:ip:${ip}`, limit: RATE_LIMIT, windowSec: WINDOW_MS / 1000 }]));
  } catch {
    return true;
  }
}

export async function POST(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  if (await isRateLimited(ip)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const formData = await req.formData();
    const file = formData.get("image") as File | null;
    if (!file) return NextResponse.json({ error: "No image" }, { status: 400 });
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File too large (max 5MB)" }, { status: 400 });
    }
    if (file.type === "image/svg+xml" || (file.name || "").toLowerCase().endsWith(".svg")) {
      return NextResponse.json({ error: "SVG uploads are not allowed" }, { status: 400 });
    }
    const ext = EXT[file.type];
    if (!ext) {
      return NextResponse.json(
        { error: "Invalid file type (use PNG, JPEG, GIF, or WebP)" },
        { status: 400 }
      );
    }

    const id = crypto.randomBytes(8).toString("hex");
    const key = `images/${id}.${ext}`;

    const { env } = await getCloudflareContext({ async: true });
    await env.IMAGES_BUCKET.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type },
    });

    await initDb();
    // Store the R2 key as the "url" field — the /images/[file] route knows
    // to treat non-http values as R2 keys.
    await saveImageRef(id, key, file.type, file.size);

    const origin = req.headers.get("x-forwarded-host")
      ? `https://${req.headers.get("x-forwarded-host")}`
      : new URL(req.url).origin;
    const url = `${origin}/images/${id}.${ext}`;

    const arrayBuffer = await file.arrayBuffer();
    const dataUrl = `data:${file.type};base64,${Buffer.from(arrayBuffer).toString("base64")}`;

    notifyEvent({
      kind: "image_upload",
      emoji: "📤",
      title: "Image uploaded",
      fields: { id, type: file.type, sizeKb: Math.round(file.size / 1024), url, ip },
    }, { req });

    return NextResponse.json({ url, preview: dataUrl });
  } catch (e) {
    notifyEvent({
      kind: "image_upload_error",
      emoji: "⚠️",
      title: "Image upload failed",
      fields: { ip, error: String(e) },
    }, { req });
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
