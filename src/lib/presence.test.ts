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
