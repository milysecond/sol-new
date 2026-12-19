import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { saveTesterVideo } from "@/lib/testers-db";
import { TESTERS_LIMITS, VIDEO_TYPES } from "@/lib/testers";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXT_TYPES: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm" };

/** Upload a tester's screen-recording (raw body, Content-Type video/*). Stored in the existing IMAGES_BUCKET R2 bucket under testers/. */
export async function POST(req: NextRequest) {
  const limited = await enforceRateLimits([ipRule(req.headers, "testers-video", 12, 60 * 60)], {
    message: "Too many uploads. Please try again later.",
  });
  if (limited) return limited;

  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > TESTERS_LIMITS.videoMaxBytes) {
    return NextResponse.json({ error: "Video is too large (max 50 MB). Please paste a video link instead." }, { status: 413 });
  }

  let type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const name = (req.headers.get("x-file-name") || "").toLowerCase();
  if (!VIDEO_TYPES[type]) {
    const ext = name.split(".").pop() || "";
    if ((!type || type === "application/octet-stream") && EXT_TYPES[ext]) type = EXT_TYPES[ext];
  }
  const ext = VIDEO_TYPES[type];
  if (!ext) {
    return NextResponse.json({ error: "Unsupported video type. Use MP4, MOV, or WebM." }, { status: 415 });
  }

  try {
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return NextResponse.json({ error: "Empty file" }, { status: 400 });
    if (buf.byteLength > TESTERS_LIMITS.videoMaxBytes) {
      return NextResponse.json({ error: "Video is too large (max 50 MB). Please paste a video link instead." }, { status: 413 });
    }
    const key = `testers/${crypto.randomBytes(16).toString("hex")}.${ext}`;
    const { env } = await getCloudflareContext({ async: true });
    await env.IMAGES_BUCKET.put(key, buf, { httpMetadata: { contentType: type } });
    await saveTesterVideo(key, type, buf.byteLength);
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "sol.new";
    return NextResponse.json({
      ok: true,
      key,
      url: `https://${host}/api/testers/video/${key.slice("testers/".length)}`,
      size: buf.byteLength,
    });
  } catch (e) {
    console.error("[testers] video upload failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: "Upload failed. Please try again or paste a video link." }, { status: 500 });
  }
}
