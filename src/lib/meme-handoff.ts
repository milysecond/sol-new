/**
 * Meme → NFT / Token handoff.
 *
 * /memes stores the finished meme (image + suggested name/description) in
 * sessionStorage and navigates to /nft or /create?from=meme. The target form
 * reads it on mount and preloads the image and text, so nobody has to
 * download and re-upload the meme.
 *
 * The payload stays until it expires (MEME_HANDOFF_TTL_MS) so switching
 * launch type on /create (Curve ↔ Flat ↔ Fair) or refreshing keeps the meme,
 * and it is cleared once the NFT is minted or the token is launched.
 * Pure helpers + injectable storage — safe to unit test in node.
 */

export type MemeHandoffTarget = "nft" | "token";

export type MemeHandoff = {
  v: 1;
  target: MemeHandoffTarget;
  /** data:image/(png|jpeg|webp);base64,… */
  image: string;
  mime: string;
  name: string;
  symbol?: string;
  description: string;
  createdAt: number;
};

export const MEME_HANDOFF_KEY = "sol.new.memeHandoff.v1";
export const MEME_HANDOFF_TTL_MS = 30 * 60 * 1000;
/** Keep well under typical 5 MB sessionStorage quotas (base64 inflates ~4/3). */
export const MEME_HANDOFF_MAX_CHARS = 3_500_000;
export const MEME_HANDOFF_PARAM = "from";
export const MEME_HANDOFF_PARAM_VALUE = "meme";

export const MEME_HANDOFF_ROUTES: Record<MemeHandoffTarget, string> = {
  nft: "/nft?from=meme",
  token: "/create?from=meme",
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp));base64,[A-Za-z0-9+/=\s]+$/;

export function isSupportedMemeDataUrl(s: unknown): s is string {
  return typeof s === "string" && s.length <= MEME_HANDOFF_MAX_CHARS && DATA_URL_RE.test(s);
}

function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Title-case a shouted meme caption: "ROSE IS BLACK" → "Rose Is Black". */
export function titleCaseCaption(s: string): string {
  return s
    .toLowerCase()
    .replace(/(^|[\s\-_/("'])([a-z])/g, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
}

/**
 * Suggest a name for the NFT/token from the captions the user typed, falling
 * back to the template name. Captions are joined with " · " when short.
 */
export function suggestMemeName(captions: readonly string[], templateName?: string): string {
  const parts = captions.map((c) => cleanText(c, 80)).filter(Boolean);
  let base = "";
  if (parts.length) {
    const joined = parts.join(" · ");
    base = joined.length <= 32 ? joined : parts[0];
  } else {
    base = cleanText(templateName, 80);
  }
  const looksShouted = base === base.toUpperCase() && /[A-Z]/.test(base);
  const named = looksShouted ? titleCaseCaption(base) : base;
  return named.slice(0, 32).trim();
}

/** Suggest a ticker from a name: letters/digits only, uppercase, max 10. */
export function suggestMemeSymbol(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  let sym = words.length >= 2 && words.length <= 5 ? words.map((w) => w[0]).join("") : words.join("");
  if (sym.length < 3 && words.length >= 2) sym = words.join("");
  return sym.toUpperCase().slice(0, 10);
}

export function memeDescription(captions: readonly string[], templateName?: string): string {
  const parts = captions.map((c) => cleanText(c, 200)).filter(Boolean);
  const tpl = cleanText(templateName, 80);
  const caption = parts.join(" / ");
  if (caption && tpl && !/^upload/i.test(tpl)) return (caption + " — " + tpl + " meme made on sol.new/memes").slice(0, 500);
  if (caption) return (caption + " — meme made on sol.new/memes").slice(0, 500);
  if (tpl) return tpl + " meme made on sol.new/memes";
  return "Meme made on sol.new/memes";
}

export function buildMemeHandoff(input: {
  target: MemeHandoffTarget;
  image: string;
  name?: string;
  symbol?: string;
  description?: string;
  now?: number;
}): MemeHandoff | null {
  if (!isSupportedMemeDataUrl(input.image)) return null;
  const mime = DATA_URL_RE.exec(input.image)?.[1] ?? "image/png";
  const name = cleanText(input.name, 32);
  return {
    v: 1,
    target: input.target,
    image: input.image,
    mime: mime === "image/jpg" ? "image/jpeg" : mime,
    name,
    symbol: cleanText(input.symbol, 10).toUpperCase() || (name ? suggestMemeSymbol(name) : undefined),
    description: cleanText(input.description, 500),
    createdAt: input.now ?? Date.now(),
  };
}

export function parseMemeHandoff(raw: string | null, now = Date.now()): MemeHandoff | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const d = data as Partial<MemeHandoff>;
  if (d.v !== 1) return null;
  if (d.target !== "nft" && d.target !== "token") return null;
  if (!isSupportedMemeDataUrl(d.image)) return null;
  if (typeof d.createdAt !== "number" || !Number.isFinite(d.createdAt)) return null;
  if (now - d.createdAt > MEME_HANDOFF_TTL_MS || d.createdAt - now > 60_000) return null;
  const name = cleanText(d.name, 32);
  return {
    v: 1,
    target: d.target,
    image: d.image,
    mime: typeof d.mime === "string" && d.mime.startsWith("image/") ? d.mime : "image/png",
    name,
    symbol: cleanText(d.symbol, 10).toUpperCase() || undefined,
    description: cleanText(d.description, 500),
    createdAt: d.createdAt,
  };
}

/** Save the handoff. Returns false if storage is unavailable or full. */
export function saveMemeHandoff(payload: MemeHandoff, storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(MEME_HANDOFF_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the pending handoff for a target page. Expired or corrupt payloads are
 * removed. When requireParam is true (default), only returns a payload if the
 * URL has ?from=meme, so an unrelated later visit to /nft is not prefilled.
 */
export function readMemeHandoff(
  target: MemeHandoffTarget,
  opts: { search?: string; requireParam?: boolean; storage?: StorageLike | null; now?: number } = {},
): MemeHandoff | null {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(MEME_HANDOFF_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  const parsed = parseMemeHandoff(raw, opts.now ?? Date.now());
  if (!parsed) {
    clearMemeHandoff(storage);
    return null;
  }
  if (opts.requireParam !== false) {
    const search = opts.search ?? (typeof window !== "undefined" ? window.location.search : "");
    const from = new URLSearchParams(search).get(MEME_HANDOFF_PARAM);
    if (from !== MEME_HANDOFF_PARAM_VALUE) return null;
  }
  return parsed.target === target ? parsed : null;
}

export function clearMemeHandoff(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(MEME_HANDOFF_KEY);
  } catch {
    /* ignore */
  }
}

/** Turn a data URL into a File the existing upload/drop handlers accept. */
export function memeDataUrlToFile(dataUrl: string, baseName = "meme"): File | null {
  const m = /^data:(image\/[a-z+]+);base64,([\s\S]*)$/.exec(dataUrl);
  if (!m) return null;
  try {
    const bin = atob(m[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const mime = m[1] === "image/jpg" ? "image/jpeg" : m[1];
    const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1] || "png";
    const safe = baseName.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "meme";
    return new File([bytes], safe + "." + ext, { type: mime });
  } catch {
    return null;
  }
}

/**
 * Browser helper for target forms: returns the meme File + text for this
 * target when the page was opened from /memes (?from=meme), else null.
 */
export function consumeMemeHandoffForForm(
  target: MemeHandoffTarget,
): { file: File; name: string; symbol: string; description: string; preview: string } | null {
  const h = readMemeHandoff(target);
  if (!h) return null;
  const file = memeDataUrlToFile(h.image, h.name || "meme");
  if (!file) return null;
  return { file, name: h.name, symbol: h.symbol || "", description: h.description, preview: h.image };
}
