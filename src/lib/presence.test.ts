import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countryName,
  enqueueArrivals,
  flagEmoji,
  isValidSessionId,
  locationLabel,
  normalizeCity,
  normalizeCountry,
  pickNewArrivals,
  type PresenceArrival,
} from "./presence";

test("session id validation", () => {
  assert.equal(isValidSessionId("abcd-1234"), true);
  assert.equal(isValidSessionId("short"), false);
  assert.equal(isValidSessionId("a".repeat(65)), false);
  assert.equal(isValidSessionId("bad id!!"), false);
  assert.equal(isValidSessionId(42), false);
});

test("country flag + name", () => {
  assert.equal(flagEmoji("AU"), "🇦🇺");
  assert.equal(flagEmoji("us"), "🇺🇸");
  assert.equal(flagEmoji("XX"), "");
  assert.equal(countryName("AU"), "Australia");
  assert.equal(normalizeCountry("T1"), "");
  assert.equal(normalizeCountry("xx"), "");
  assert.equal(normalizeCountry("USA"), "");
});

test("location labels", () => {
  assert.equal(locationLabel("AU", "Melbourne"), "🇦🇺 Melbourne");
  assert.equal(locationLabel("AU", ""), "🇦🇺 Australia");
  assert.equal(locationLabel("", ""), "somewhere");
  assert.equal(locationLabel("XX", ""), "somewhere");
  assert.equal(locationLabel("", "Paris"), "Paris");
  assert.equal(normalizeCity("S%C3%A3o%20Paulo"), "São Paulo");
  assert.equal(normalizeCity("%E0%A4%A"), "%E0%A4%A");
});

test("arrival dedupe skips announced + own", () => {
  const mk = (id: string, country: string, city: string): PresenceArrival => ({
    id,
    country,
    city,
    label: locationLabel(country, city),
    at: Date.now(),
  });
  const announced = new Set<string>();
  const own = new Set(["me"]);
  const first = pickNewArrivals([mk("me", "AU", "Melbourne"), mk("a", "AU", "Melbourne")], announced, own);
  assert.deepEqual(first, [{ id: "a", text: "🇦🇺 Melbourne arrived" }]);
  const second = pickNewArrivals([mk("a", "AU", "Melbourne"), mk("b", "US", "")], announced, own);
  assert.deepEqual(second, [{ id: "b", text: "🇺🇸 United States arrived" }]);
  assert.deepEqual(pickNewArrivals(undefined, announced, own), []);
});

test("arrival queue caps at 3", () => {
  const q = enqueueArrivals([1, 2], [3, 4, 5]);
  assert.deepEqual(q, [3, 4, 5]);
});

// --- SNPM-93: arrival chime spam fixes ---
import {
  PRESENCE_ARRIVAL_MIN_DWELL_MS,
  ARRIVAL_CITY_REPEAT_MS,
  collapseCityBursts,
  isLikelyBotUserAgent,
  mergeCitySeen,
} from "./presence";
import {
  ARRIVAL_SOUND_COOLDOWN_MS as SOUND_COOLDOWN,
  claimCrossTabChime,
  isActivePresenceTab,
} from "./presence-sound";

test("bot user agents are detected; real browsers are not", () => {
  for (const ua of [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0 Safari/537.36",
    "curl/8.5.0",
    "python-requests/2.31.0",
    "",
  ]) assert.equal(isLikelyBotUserAgent(ua), true, ua);
  assert.equal(isLikelyBotUserAgent(undefined), true);
  for (const ua of [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  ]) assert.equal(isLikelyBotUserAgent(ua), false, ua);
});

test("arrivals require a minimum dwell", () => {
  assert.equal(PRESENCE_ARRIVAL_MIN_DWELL_MS, 15_000);
});

test("same-city bursts collapse to one notice per window", () => {
  const seen: Record<string, number> = {};
  const wil = (id: string) => ({ id, country: "US", city: "Wilmington", label: "🇺🇸 Wilmington" });
  const t0 = 1_000_000;
  const first = collapseCityBursts([wil("a"), wil("b"), wil("c"), { id: "d", country: "AU", city: "Melbourne", label: "🇦🇺 Melbourne" }], seen, t0);
  assert.deepEqual(first.map((n) => n.id), ["a", "d"]);
  // More Wilmington within the window: dropped.
  assert.deepEqual(collapseCityBursts([wil("e")], seen, t0 + 20_000), []);
  // After the window: allowed again.
  assert.deepEqual(collapseCityBursts([wil("f")], seen, t0 + ARRIVAL_CITY_REPEAT_MS).map((n) => n.id), ["f"]);
  assert.deepEqual(mergeCitySeen({ x: 1, y: 5 }, { x: 3, z: 2 }), { x: 3, y: 5, z: 2 });
});

test("cross-tab chime claim allows one chime per 20s across tabs", () => {
  assert.equal(SOUND_COOLDOWN, 20_000);
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const t0 = 5_000_000;
  assert.equal(claimCrossTabChime(t0, SOUND_COOLDOWN, storage), true); // tab 1
  assert.equal(claimCrossTabChime(t0 + 500, SOUND_COOLDOWN, storage), false); // tab 2
  assert.equal(claimCrossTabChime(t0 + 19_999, SOUND_COOLDOWN, storage), false); // tab 3
  assert.equal(claimCrossTabChime(t0 + 20_000, SOUND_COOLDOWN, storage), true);
});

test("only the visible, focused tab may chime", () => {
  assert.equal(isActivePresenceTab({ visibilityState: "visible", hasFocus: () => true }), true);
  assert.equal(isActivePresenceTab({ visibilityState: "visible", hasFocus: () => false }), false);
  assert.equal(isActivePresenceTab({ visibilityState: "hidden", hasFocus: () => true }), false);
  assert.equal(isActivePresenceTab(undefined), false);
});
