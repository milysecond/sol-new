/**
 * Push subscription input validation (audit M-5). Pure — unit tested.
 *
 * The Web Push endpoint URL is an unguessable capability issued by the
 * browser's push service, so holding it is what proves you own the
 * subscription (that is also what DELETE keys on). What we must stop is
 * storing arbitrary URLs: the server POSTs to every stored endpoint, so an
 * unchecked endpoint is a server-side request to anywhere.
 */

/** Exact hosts and `.suffix` patterns of the major Web Push services. */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const PUSH_SUFFIXES = [".notify.windows.com", ".push.apple.com", ".push.services.mozilla.com"];

export function isAllowedPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 1024) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (u.port && u.port !== "443") return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length);
}

/** base64url key material from PushSubscription.toJSON(). */
export function isPushKey(raw: unknown, maxLen = 200): raw is string {
  return typeof raw === "string" && raw.length >= 8 && raw.length <= maxLen && /^[A-Za-z0-9_-]+=*$/.test(raw);
}

/** APNs device token: hex, 64–200 chars. */
export function isApnsToken(raw: unknown): raw is string {
  return typeof raw === "string" && /^[0-9a-fA-F]{64,200}$/.test(raw);
}

/** Sanitize a comma-separated topic list (slugs only, ≤ 8 topics); default "tx,launch". */
export function normalizeTopics(raw: unknown): string {
  if (typeof raw !== "string") return "tx,launch";
  const picked = raw
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => /^[a-z0-9_-]{1,32}$/.test(t));
  return picked.length ? [...new Set(picked)].slice(0, 8).join(",") : "tx,launch";
}

/** Default topics for a new device subscription: transaction alerts + new token launches. */
export const DEFAULT_TOPICS = "tx,launch";

/** Split a stored comma-separated topic list into exact topic slugs. */
export function topicList(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return [...new Set(raw.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

/** Exact membership test (so "launch" never matches a different topic like "launches"). */
export function topicsInclude(topics: unknown, topic: string): boolean {
  return topicList(topics).includes(topic.toLowerCase());
}

/**
 * Turn one topic on/off while keeping every other topic on the device.
 * current null/undefined means "no stored preference yet" -> start from the default.
 * Returns "" when every topic is off (stored as-is; never re-expanded to the default).
 */
export function setTopicEnabled(current: unknown, topic: string, enabled: boolean): string {
  const list = typeof current === "string" ? topicList(current) : topicList(DEFAULT_TOPICS);
  const t = topic.toLowerCase();
  const next = list.filter((x) => x !== t);
  if (enabled) next.push(t);
  return [...new Set(next)].slice(0, 8).join(",");
}
