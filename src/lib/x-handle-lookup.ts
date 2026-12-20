/**
 * Live X handle lookup for @handle gifts (public profile preview).
 *
 * Upstream: FxTwitter / FxEmbed public profile API
 *   GET https://api.fxtwitter.com/2/profile/<handle>
 *     200 -> { code: 200, user: { id, screen_name, name, avatar_url, followers, verification: { verified } } }
 *     404 -> { code: 404, message: "User not found" }
 * (The legacy https://api.fxtwitter.com/<handle> path 302-redirects missing
 * users to GitHub instead of returning JSON 404, so we use /2/profile.)
 * Optional fallback: X API v2 GET /2/users/by/username/<handle> when
 * X_BEARER_TOKEN is configured.
 *
 * Pure parsing helpers are unit tested; fetchXProfile() never throws.
 */
import { normalizeXHandle } from "@/lib/x-gifts";
import { envVar } from "@/lib/env-var";

export type XProfile = {
  id: string | null;
  /** Exact casing from X */
  screenName: string;
  name: string;
  avatarUrl: string | null;
  verified: boolean;
  verifiedType: string | null;
  followers: number | null;
  description: string | null;
};

export type XLookupResult =
  | { status: "found"; handle: string; profile: XProfile }
  | { status: "not_found"; handle: string }
  | { status: "unavailable"; handle: string };

export const X_LOOKUP_TIMEOUT_MS = 6_000;

/** Normalize + validate a lookup query. Returns lowercase handle or null. */
export function parseLookupHandle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  // Accept pasted profile URLs: https://x.com/elonmusk, twitter.com/@elonmusk
  const m = s.match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})(?:[/?#].*)?$/i);
  if (m?.[1]) s = m[1];
  return normalizeXHandle(s);
}

function safeAvatarUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    if (!/(^|\.)twimg\.com$/.test(u.hostname)) return null;
    // Request a slightly larger avatar than _normal for crisp previews
    return u.toString().replace(/_normal\.(jpg|jpeg|png|webp)$/i, "_200x200.$1");
  } catch {
    return null;
  }
}

type FxUser = {
  id?: unknown;
  screen_name?: unknown;
  name?: unknown;
  avatar_url?: unknown;
  followers?: unknown;
  description?: unknown;
  verified?: unknown;
  verification?: { verified?: unknown; type?: unknown } | null;
};

/** Parse an FxTwitter profile response into a lookup result. */
export function parseFxProfileResponse(
  httpStatus: number,
  body: unknown,
  handle: string,
): XLookupResult {
  const b = (body && typeof body === "object" ? body : {}) as { code?: unknown; user?: FxUser | null };
  const code = typeof b.code === "number" ? b.code : httpStatus;
  if (httpStatus === 404 || code === 404) return { status: "not_found", handle };
  if (httpStatus < 200 || httpStatus >= 300 || !b.user || typeof b.user !== "object") {
    return { status: "unavailable", handle };
  }
  const u = b.user;
  const screenName = typeof u.screen_name === "string" && u.screen_name ? u.screen_name : null;
  if (!screenName) return { status: "unavailable", handle };
  if (screenName.toLowerCase() !== handle.toLowerCase()) {
    // Upstream returned a different account; don't show a misleading preview.
    return { status: "unavailable", handle };
  }
  const verified =
    typeof u.verification?.verified === "boolean"
      ? u.verification.verified
      : typeof u.verified === "boolean"
        ? u.verified
        : false;
  return {
    status: "found",
    handle,
    profile: {
      id: u.id != null ? String(u.id) : null,
      screenName,
      name: typeof u.name === "string" && u.name ? u.name : screenName,
      avatarUrl: safeAvatarUrl(u.avatar_url),
      verified,
      verifiedType: typeof u.verification?.type === "string" ? u.verification.type : null,
      followers: typeof u.followers === "number" && Number.isFinite(u.followers) ? u.followers : null,
      description: typeof u.description === "string" ? u.description.slice(0, 280) : null,
    },
  };
}

/** Parse an X API v2 users/by/username response (fallback). */
export function parseXApiUserResponse(httpStatus: number, body: unknown, handle: string): XLookupResult {
  const b = (body && typeof body === "object" ? body : {}) as {
    data?: { id?: string; name?: string; username?: string; profile_image_url?: string; verified?: boolean; verified_type?: string; public_metrics?: { followers_count?: number }; description?: string };
    errors?: Array<{ title?: string }>;
  };
  if (b.data && typeof b.data.username === "string") {
    if (b.data.username.toLowerCase() !== handle.toLowerCase()) return { status: "unavailable", handle };
    return {
      status: "found",
      handle,
      profile: {
        id: b.data.id ?? null,
        screenName: b.data.username,
        name: b.data.name || b.data.username,
        avatarUrl: safeAvatarUrl(b.data.profile_image_url),
        verified: Boolean(b.data.verified) || (typeof b.data.verified_type === "string" && b.data.verified_type !== "none"),
        verifiedType: b.data.verified_type ?? null,
        followers: typeof b.data.public_metrics?.followers_count === "number" ? b.data.public_metrics.followers_count : null,
        description: typeof b.data.description === "string" ? b.data.description.slice(0, 280) : null,
      },
    };
  }
  if (httpStatus === 200 && Array.isArray(b.errors) && b.errors.some((e) => /not found/i.test(e?.title ?? ""))) {
    return { status: "not_found", handle };
  }
  if (httpStatus === 404) return { status: "not_found", handle };
  return { status: "unavailable", handle };
}

async function fetchJson(url: string, headers?: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), X_LOOKUP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "sol.new (+https://sol.new)", ...(headers ?? {}) },
      redirect: "manual",
      signal: ctrl.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(t);
  }
}

/** Parse a vxTwitter profile response (fallback; no verified flag available). */
export function parseVxProfileResponse(httpStatus: number, body: unknown, handle: string): XLookupResult {
  const b = (body && typeof body === "object" ? body : {}) as {
    screen_name?: unknown;
    name?: unknown;
    id?: unknown;
    profile_image_url?: unknown;
    followers_count?: unknown;
    description?: unknown;
    error?: unknown;
  };
  if (httpStatus >= 200 && httpStatus < 300 && typeof b.screen_name === "string" && b.screen_name) {
    if (b.screen_name.toLowerCase() !== handle.toLowerCase()) return { status: "unavailable", handle };
    return {
      status: "found",
      handle,
      profile: {
        id: b.id != null ? String(b.id) : null,
        screenName: b.screen_name,
        name: typeof b.name === "string" && b.name ? b.name : b.screen_name,
        avatarUrl: safeAvatarUrl(b.profile_image_url),
        verified: false,
        verifiedType: null,
        followers:
          typeof b.followers_count === "number" && Number.isFinite(b.followers_count) ? b.followers_count : null,
        description: typeof b.description === "string" ? b.description.slice(0, 280) : null,
      },
    };
  }
  return { status: "unavailable", handle };
}

/**
 * Look up a public X profile by (already normalized) handle. Never throws.
 *
 * FxTwitter /2/profile is primary (it has the verified flag and a JSON 404),
 * but it has been observed returning 404 "User not found" for real accounts
 * (e.g. NASA, jack). So a FxTwitter 404 is only reported as not_found when the
 * vxTwitter fallback also fails to find the account; if vxTwitter finds it,
 * the profile is returned (without a verified badge).
 */
export async function fetchXProfile(handle: string): Promise<XLookupResult> {
  let fx: XLookupResult = { status: "unavailable", handle };
  try {
    const res = await fetchJson(`https://api.fxtwitter.com/2/profile/${encodeURIComponent(handle)}`);
    fx = parseFxProfileResponse(res.status, res.body, handle);
  } catch {
    /* unavailable */
  }
  if (fx.status === "found") return fx;

  const bearer = envVar("X_BEARER_TOKEN");
  if (bearer) {
    try {
      const x = await fetchJson(
        `https://api.x.com/2/users/by/username/${encodeURIComponent(handle)}?user.fields=profile_image_url,verified,verified_type,public_metrics,description`,
        { Authorization: `Bearer ${bearer}` },
      );
      const parsed = parseXApiUserResponse(x.status, x.body, handle);
      if (parsed.status === "found") return parsed;
      if (parsed.status === "not_found" && fx.status === "not_found") return parsed;
    } catch {
      /* fall through */
    }
  }

  try {
    const vx = await fetchJson(`https://api.vxtwitter.com/${encodeURIComponent(handle)}`);
    const parsed = parseVxProfileResponse(vx.status, vx.body, handle);
    if (parsed.status === "found") return parsed;
  } catch {
    /* unavailable */
  }

  // Neither source confirmed the account. Only call it missing when FxTwitter
  // explicitly said so; otherwise report unavailable so sending isn't blocked.
  return fx.status === "not_found" ? { status: "not_found", handle } : { status: "unavailable", handle };
}
