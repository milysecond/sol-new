import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getTesterVideo } from "@/lib/testers-db";
import { VIDEO_KEY_RE } from "@/lib/testers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stream an uploaded tester video from R2 (unguessable 128-bit key). Supports Range for seeking. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ file: string }> }) {
  const { file } = await ctx.params;
  const key = `testers/${file}`;
  if (!VIDEO_KEY_RE.test(key)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const meta = await getTesterVideo(key);
  if (!meta) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { env } = await getCloudflareContext({ async: true });
  const size = Number(meta.size_bytes) || 0;
  const headers = new Headers({
    "content-type": meta.content_type || "video/mp4",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=3600",
    "x-content-type-options": "nosniff",
    "content-disposition": "inline",
  });

  const range = req.headers.get("range");
  const m = range && size ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    end = Math.min(end, size - 1);
    if (start > end || start >= size) {
      return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    }
    const obj = await env.IMAGES_BUCKET.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) return NextResponse.json({ error: "Not found" }, { status: 404 });
    headers.set("content-range", `bytes ${start}-${end}/${size}`);
    headers.set("content-length", String(end - start + 1));
    return new NextResponse(obj.body, { status: 206, headers });
  }

  const obj = await env.IMAGES_BUCKET.get(key);
  if (!obj) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (size) headers.set("content-length", String(size));
  return new NextResponse(obj.body, { status: 200, headers });
}
