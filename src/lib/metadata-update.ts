/**
 * Signed token-metadata edits (audit M-6). Shared by the edit page (client) and
 * PATCH /api/token/[mint]/metadata (server). Pure — unit tested.
 *
 * v2 message binds the exact `updates` payload:
 *   sol.new:update-metadata:v2:<mint>:<nonce>:<sha256-hex(canonical updates)>
 * so a captured signature can't be replayed with different fields, and the
 * server records each signature as used so it can't be replayed at all.
 */

export const EDITABLE_METADATA_KEYS = [
  "description",
  "image",
  "website",
  "twitter",
  "telegram",
  "discord",
  "instagram",
  "github",
  "youtube",
  "tiktok",
] as const;
export type EditableMetadataKey = (typeof EDITABLE_METADATA_KEYS)[number];

/** Fields that must be https URLs. */
const URL_ONLY = new Set<string>(["image", "website", "youtube", "discord"]);
/** Fields that may be an https URL or a plain @handle. */
const URL_OR_HANDLE = new Set<string>(["twitter", "telegram", "instagram", "github", "tiktok"]);
const MAX_LEN = 500;

/** Stable JSON: sorted keys, only editable keys, string|null values. */
export function canonicalUpdates(updates: Record<string, unknown>): string {
  const out: Record<string, string | null> = {};
  for (const k of Object.keys(updates).sort()) {
    if (!(EDITABLE_METADATA_KEYS as readonly string[]).includes(k)) continue;
    const v = updates[k];
    out[k] = typeof v === "string" ? v : null;
  }
  return JSON.stringify(out);
}

export async function updatesHash(updates: Record<string, unknown>): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalUpdates(updates)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function metadataUpdateMessage(mint: string, nonce: number, updates: Record<string, unknown>): Promise<string> {
  return `sol.new:update-metadata:v2:${mint}:${nonce}:${await updatesHash(updates)}`;
}

/** https URL (bare domains like "example.com" are upgraded to https://). */
export function normalizeHttpsUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.length > MAX_LEN || /\s/.test(s)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s) ? `https://${s}` : null;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const HANDLE = /^@?[A-Za-z0-9_.-]{1,64}$/;

export type ValidatedUpdates =
  | { ok: true; updates: Partial<Record<EditableMetadataKey, string | null>> }
  | { ok: false; error: string };

/**
 * Validate + normalize edits. Unknown keys are ignored (name/symbol are locked);
 * null/"" clears a field; bad values are rejected with a field-specific error.
 */
export function validateMetadataUpdates(updates: Record<string, unknown>): ValidatedUpdates {
  const out: Partial<Record<EditableMetadataKey, string | null>> = {};
  for (const [k, v] of Object.entries(updates)) {
    if (!(EDITABLE_METADATA_KEYS as readonly string[]).includes(k)) continue;
    const key = k as EditableMetadataKey;
    if (v === null || v === "") {
      out[key] = null;
      continue;
    }
    if (typeof v !== "string" || v.length > MAX_LEN) return { ok: false, error: `Invalid ${key}` };
    if (key === "description") {
      out[key] = v;
    } else if (URL_ONLY.has(key)) {
      const url = normalizeHttpsUrl(v);
      if (!url) return { ok: false, error: `${key} must be an https:// link` };
      out[key] = url;
    } else if (URL_OR_HANDLE.has(key)) {
      const t = v.trim();
      if (HANDLE.test(t)) out[key] = t;
      else {
        const url = normalizeHttpsUrl(t);
        if (!url) return { ok: false, error: `${key} must be an https:// link or @handle` };
        out[key] = url;
      }
    }
  }
  return { ok: true, updates: out };
}
