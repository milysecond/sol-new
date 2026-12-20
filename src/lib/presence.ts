/**
 * Live visitor presence helpers (pure — safe for server + client + tests).
 * Backed by Turso `live_presence` (see presence-db.ts). Never stores raw IPs.
 */

import type { VisitorStats } from "@/lib/visitor-stats";

export const PRESENCE_ACTIVE_MS = 90_000;
export const PRESENCE_ARRIVAL_MS = 30_000;
export const PRESENCE_HEARTBEAT_MS = 15_000;
export const PRESENCE_TOP_LOCATIONS = 15;
export const PRESENCE_MAX_ARRIVALS = 10;
/**
 * A session only counts as an "arrival" once it has stayed (and heartbeated again)
 * for at least this long. Single-hit bots / crawlers / link previews that load and
 * leave never qualify, so they can't trigger arrival text or chimes.
 */
export const PRESENCE_ARRIVAL_MIN_DWELL_MS = 15_000;
/** Repeated arrivals from the same city within this window are collapsed into one notice. */
export const ARRIVAL_CITY_REPEAT_MS = 60_000;
export const ARRIVAL_QUEUE_CAP = 3;
export const ARRIVAL_VISIBLE_MS = 4_000;

export type PresenceLocation = { country: string; city: string; count: number; label: string };
export type PresenceArrival = { id: string; country: string; city: string; label: string; at: number };
export type PresenceSnapshot = {
  count: number;
  locations: PresenceLocation[];
  arrivals: PresenceArrival[];
  /** Hashed id of the caller's own session (POST only) so the client can skip its own arrival. */
  you?: string;
  /** Unique-visitor counters (omitted if the stats store is unavailable). */
  visitors?: VisitorStats;
};

const SESSION_RE = /^[A-Za-z0-9-]{8,64}$/;

export function isValidSessionId(v: unknown): v is string {
  return typeof v === "string" && SESSION_RE.test(v);
}

/** Country codes Cloudflare uses for unknown / Tor / anonymizers. */
const UNKNOWN_CC = new Set(["", "XX", "T1", "A1", "A2"]);

export function normalizeCountry(cc: unknown): string {
  if (typeof cc !== "string") return "";
  const c = cc.trim().toUpperCase();
  if (UNKNOWN_CC.has(c) || !/^[A-Z]{2}$/.test(c)) return "";
  return c;
}

export function normalizeCity(city: unknown): string {
  if (typeof city !== "string") return "";
  let c = city.trim();
  // cf-ipcity can be percent-encoded.
  if (/%[0-9A-Fa-f]{2}/.test(c)) {
    try {
      c = decodeURIComponent(c);
    } catch {
      /* keep raw */
    }
  }
  // Strip control chars and cap length (untrusted header input).
  c = c.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return c.slice(0, 64);
}

export function flagEmoji(cc: string): string {
  const c = normalizeCountry(cc);
  if (!c) return "";
  return String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65, 0x1f1e6 + c.charCodeAt(1) - 65);
}

let regionNames: Intl.DisplayNames | null | undefined;
export function countryName(cc: string): string {
  const c = normalizeCountry(cc);
  if (!c) return "";
  try {
    regionNames ??= new Intl.DisplayNames(["en"], { type: "region" });
    const n = regionNames?.of(c);
    return n && n !== c ? n : c;
  } catch {
    return c;
  }
}

/** "🇦🇺 Melbourne" | "🇦🇺 Australia" | "somewhere" */
export function locationLabel(country: string, city: string): string {
  const cc = normalizeCountry(country);
  const c = normalizeCity(city);
  const flag = flagEmoji(cc);
  if (c) return flag ? `${flag} ${c}` : c;
  if (cc) {
    const name = countryName(cc);
    return flag ? `${flag} ${name}` : name;
  }
  return "somewhere";
}

export type ArrivalNotice = { id: string; text: string };

/**
 * Pick new arrival notices from a snapshot: skip already-announced ids and the
 * caller's own session. Marks picked ids as announced (mutates `announced`).
 */
export function pickNewArrivals(
  arrivals: PresenceArrival[] | undefined,
  announced: Set<string>,
  ownIds: Set<string>,
): ArrivalNotice[] {
  const out: ArrivalNotice[] = [];
  for (const a of arrivals ?? []) {
    if (!a || typeof a.id !== "string" || !a.id) continue;
    if (announced.has(a.id) || ownIds.has(a.id)) continue;
    announced.add(a.id);
    out.push({ id: a.id, text: `${a.label || locationLabel(a.country, a.city)} arrived` });
  }
  return out;
}

/** Append notices to the queue, keeping at most `cap` (drops oldest). */
export function enqueueArrivals<T>(queue: T[], next: T[], cap = ARRIVAL_QUEUE_CAP): T[] {
  return [...queue, ...next].slice(-cap);
}

/** Obvious non-human clients (crawlers, headless browsers, HTTP libraries, monitors). */
const BOT_UA_RE =
  /bot\b|bot\/|crawl|spider|slurp|headless|phantomjs|puppeteer|playwright|selenium|python-requests|python-urllib|aiohttp|httpx|go-http-client|node-fetch|undici|axios|curl\/|wget\/|libwww|scrapy|facebookexternalhit|preview|monitor|uptime|pingdom|lighthouse|chrome-lighthouse/i;

export function isLikelyBotUserAgent(ua: unknown): boolean {
  if (typeof ua !== "string") return true; // real browsers always send a User-Agent
  const s = ua.trim();
  if (!s) return true;
  return BOT_UA_RE.test(s);
}

export type CitySeen = Record<string, number>;

export function arrivalCityKey(a: { country?: string; city?: string; label?: string }): string {
  const cc = normalizeCountry(a.country);
  const city = normalizeCity(a.city).toLowerCase();
  if (cc || city) return `${cc}|${city}`;
  return (a.label || "somewhere").toLowerCase();
}

/**
 * Collapse arrival bursts: keep at most one notice per city, and drop cities that
 * were already announced within `windowMs` (shared across tabs via `seen`).
 * Mutates `seen` with the cities kept.
 */
export function collapseCityBursts<T extends { country?: string; city?: string; label?: string }>(
  notices: T[],
  seen: CitySeen,
  now: number,
  windowMs = ARRIVAL_CITY_REPEAT_MS,
): T[] {
  const out: T[] = [];
  for (const n of notices) {
    const key = arrivalCityKey(n);
    const last = seen[key];
    if (typeof last === "number" && now - last < windowMs) continue;
    seen[key] = now;
    out.push(n);
  }
  // Bound the map.
  for (const [k, t] of Object.entries(seen)) if (now - t >= windowMs) delete seen[k];
  return out;
}

/** Merge two city-seen maps, keeping the most recent timestamp per city. */
export function mergeCitySeen(a: CitySeen, b: CitySeen): CitySeen {
  const out: CitySeen = { ...a };
  for (const [k, t] of Object.entries(b)) {
    if (typeof t === "number" && (!(k in out) || t > out[k]!)) out[k] = t;
  }
  return out;
}
