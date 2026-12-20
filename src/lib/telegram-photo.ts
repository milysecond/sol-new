/**
 * Telegram launch-post photos.
 *
 * Every public-channel token launch post must carry an image. This module:
 *  - normalizes image URLs (relative → https://sol.new, ipfs:// → gateway, http → https),
 *  - resolves the image from the token metadata JSON when no image URL was supplied,
 *  - downloads the image bytes and uploads them to Telegram as multipart/form-data
 *    (so Telegram never has to fetch our edge / IPFS / WebP URLs itself),
 *  - falls back to the token's sol.new card image (/token/<mint>/opengraph-image, PNG),
 *  - fits captions to Telegram's 1,024-character sendPhoto caption limit.
 *
 * Pure helpers are exported for unit tests; nothing here throws to the caller.
 */

export const SITE_ORIGIN = "https://sol.new";
export const IPFS_GATEWAY = "https://nftstorage.link/ipfs/";
/** Telegram Bot API limit for sendPhoto captions. */
export const TG_CAPTION_LIMIT = 1024;
/** Telegram sendPhoto limit is 10 MB; stay safely under it. */
export const MAX_PHOTO_BYTES = 9 * 1024 * 1024;
const MAX_METADATA_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 8_000;

export type PhotoBytes = { bytes: Uint8Array; contentType: string; ext: string };

/** The token's sol.new card image (PNG, 1200×630). Works for every launch type. */
export function tokenCardImageUrl(mint: string | null | undefined): string {
  const m = (mint ?? "").trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m)) return SITE_ORIGIN + "/opengraph-image";
  return SITE_ORIGIN + "/token/" + m + "/opengraph-image";
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/**
 * Normalize an image reference into something fetchable over HTTPS.
 * Returns a `data:` URI unchanged (handled separately), an https URL, or null.
 */
export function normalizeImageUrl(raw: unknown, base: string = SITE_ORIGIN): string | null {
  if (typeof raw !== "string") return null;
  let u = raw.replace(/\0/g, "").trim();
  if (!u) return null;
  if (/^data:image\//i.test(u)) return u;
  if (/^ipfs:\/\//i.test(u)) {
    const path = u.slice("ipfs://".length).replace(/^ipfs\//i, "");
    if (!path) return null;
    u = IPFS_GATEWAY + path;
  } else if (u.startsWith("//")) {
    u = "https:" + u;
  } else if (u.startsWith("/")) {
    u = base.replace(/\/$/, "") + u;
  } else if (/^http:\/\//i.test(u)) {
    u = "https://" + u.slice("http://".length);
  }
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== "https:") return null;
    if (isPrivateHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Sniff image type from magic bytes. Telegram sendPhoto accepts JPEG, PNG, GIF (static) and WebP. */
export function sniffImageType(b: Uint8Array): { contentType: string; ext: string } | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { contentType: "image/png", ext: "png" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { contentType: "image/jpeg", ext: "jpg" };
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { contentType: "image/gif", ext: "gif" };
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) return { contentType: "image/webp", ext: "webp" };
  return null;
}

function decodeDataUri(uri: string): PhotoBytes | null {
  const m = /^data:(image\/[a-z0-9.+-]+)(;base64)?,(.*)$/i.exec(uri);
  if (!m) return null;
  try {
    let bytes: Uint8Array;
    if (m[2]) {
      const bin = atob(m[3].replace(/\s/g, ""));
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(m[3]));
    }
    const t = sniffImageType(bytes);
    if (!t || bytes.byteLength > MAX_PHOTO_BYTES) return null;
    return { bytes, ...t };
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, accept: string): Promise<Response | null> {
  try {
    return await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: accept, "User-Agent": "sol.new-telegram-notifier" },
      redirect: "follow",
    });
  } catch {
    return null;
  }
}

/** Download an image (https URL or data: URI) and verify it is a real image. */
export async function fetchImageBytes(ref: string): Promise<PhotoBytes | null> {
  if (/^data:/i.test(ref)) return decodeDataUri(ref);
  const res = await fetchWithTimeout(ref, "image/*");
  if (!res || !res.ok) return null;
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_PHOTO_BYTES) return null;
  try {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) return null;
    const t = sniffImageType(bytes);
    if (!t) return null;
    return { bytes, ...t };
  } catch {
    return null;
  }
}

/** Read `image` from a token metadata JSON URI (https, ipfs or relative). */
export async function imageFromMetadataUri(metadataUri: unknown): Promise<string | null> {
  const url = normalizeImageUrl(metadataUri);
  if (!url || url.startsWith("data:")) return null;
  const res = await fetchWithTimeout(url, "application/json");
  if (!res || !res.ok) return null;
  try {
    const text = (await res.text()).slice(0, MAX_METADATA_BYTES);
    const j = JSON.parse(text) as { image?: unknown; properties?: { files?: Array<{ uri?: unknown }> } };
    const direct = normalizeImageUrl(j.image);
    if (direct) return direct;
    const file = j.properties?.files?.[0]?.uri;
    return normalizeImageUrl(file);
  } catch {
    return null;
  }
}

/**
 * Ordered list of image candidates for a launch post:
 * explicit image → metadata JSON image → sol.new token card (PNG) → site OG image.
 */
export async function resolveLaunchImageCandidates(input: {
  imageUrl?: string | null;
  metadataUri?: string | null;
  mintAddress?: string | null;
}): Promise<string[]> {
  const out: string[] = [];
  const push = (u: string | null) => {
    if (u && !out.includes(u)) out.push(u);
  };
  push(normalizeImageUrl(input.imageUrl));
  if (out.length === 0 && input.metadataUri) {
    push(await imageFromMetadataUri(input.metadataUri));
  }
  push(tokenCardImageUrl(input.mintAddress));
  push(SITE_ORIGIN + "/opengraph-image");
  return out;
}

/** Length Telegram counts (UTF-16 code units, same as JS string length). */
export function captionLength(s: string): number {
  return s.length;
}

/**
 * Truncate an HTML-parse-mode caption to `limit` chars without splitting
 * entities, tags or surrogate pairs, preferring to cut at a line break.
 * Adds an ellipsis and closes any tags left open.
 */
export function truncateCaption(caption: string, limit: number = TG_CAPTION_LIMIT): string {
  if (caption.length <= limit) return caption;

  const cutAt = (budget: number): { text: string; closers: string } => {
    let cut = Math.max(0, budget);
    // Prefer the last newline within the budget (keep at least half the budget).
    const nl = caption.lastIndexOf("\n", cut);
    if (nl >= Math.floor(cut / 2)) cut = nl;
    let s = caption.slice(0, cut);
    // Don't split a surrogate pair.
    if (/[\uD800-\uDBFF]$/.test(s)) s = s.slice(0, -1);
    // Don't split an HTML entity.
    const amp = s.lastIndexOf("&");
    if (amp >= 0 && !s.slice(amp).includes(";") && s.length - amp <= 10) s = s.slice(0, amp);
    // Don't split a tag.
    const lt = s.lastIndexOf("<");
    if (lt >= 0 && !s.slice(lt).includes(">")) s = s.slice(0, lt);
    // Close any tags left open (caption markup is simple: b, i, code, a).
    const open: string[] = [];
    const re = /<(\/?)([a-zA-Z]+)(?:\s[^>]*)?>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const tag = m[2].toLowerCase();
      if (m[1]) {
        const idx = open.lastIndexOf(tag);
        if (idx >= 0) open.splice(idx, 1);
      } else {
        open.push(tag);
      }
    }
    return { text: s.replace(/\s+$/, ""), closers: open.reverse().map((t) => "</" + t + ">").join("") };
  };

  let budget = limit - 1; // room for "…"
  for (let i = 0; i < 20; i++) {
    const { text, closers } = cutAt(budget);
    const result = text + "…" + closers;
    if (result.length <= limit) return result;
    budget -= result.length - limit;
  }
  // Pathological markup: plain-text fallback.
  return caption.slice(0, Math.max(0, limit - 1)).replace(/<[^>]*$/, "") + "…";
}
