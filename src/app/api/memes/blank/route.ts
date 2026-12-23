import { NextRequest, NextResponse } from "next/server";

/**
 * Same-origin image proxy for the /memes studio.
 *
 * Meme blanks live on the memes.sol.new asset host (and classic blanks on
 * memegen / imgflip). Canvas export needs CORS-clean images, so /memes loads
 * every blank through this route instead of cross-origin.
 *
 *   /api/memes/blank?path=/templates/drake.jpg   (asset on memes.sol.new)
 *   /api/memes/blank?url=https://i.imgflip.com/… (allow-listed remote host)
 */

const ASSET_ORIGIN = "https://memes.sol.new";
const ASSET_PREFIXES = ["/templates/", "/imgflip-metasal/", "/faces/"];
const REMOTE_HOSTS = ["api.memegen.link", "i.imgflip.com", "imgflip.com"];

const CACHE = "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400";

function resolveTarget(sp: URLSearchParams): URL | null {
  const path = sp.get("path");
  if (path) {
    if (!path.startsWith("/") || path.startsWith("//") || path.includes("..") || path.includes("\\")) return null;
    if (!ASSET_PREFIXES.some((p) => path.startsWith(p))) return null;
    return new URL(path, ASSET_ORIGIN);
  }
  const raw = sp.get("url");
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.hostname === "memes.sol.new" || u.hostname === "memes.metasal.xyz") {
    return ASSET_PREFIXES.some((p) => u.pathname.startsWith(p)) ? new URL(u.pathname, ASSET_ORIGIN) : null;
  }
  if (!REMOTE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null;
  return u;
}

export async function GET(req: NextRequest) {
  const target = resolveTarget(req.nextUrl.searchParams);
  if (!target) {
    return NextResponse.json({ error: "Unknown or disallowed image" }, { status: 400 });
  }
  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      headers: { "User-Agent": "sol.new-memes/1.0", Accept: "image/*" },
    });
  } catch {
    return NextResponse.json({ error: "Image fetch failed" }, { status: 502 });
  }
  if (!upstream.ok) {
    return NextResponse.json({ error: `Image unavailable (${upstream.status})` }, { status: 502 });
  }
  const type = upstream.headers.get("content-type") || "image/jpeg";
  if (!type.startsWith("image/")) {
    return NextResponse.json({ error: "Not an image" }, { status: 415 });
  }
  return new NextResponse(upstream.body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
