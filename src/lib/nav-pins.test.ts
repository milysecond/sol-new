/** Pinned favourite menu items store. Run: npm run test:nav-pins */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PINNED_NAV_ITEMS,
  PINNED_NAV_KEY,
  isPinLimitReached,
  isPinnableNavHref,
  normalizeNavHref,
  parsePins,
  pinnedNavEntries,
  sanitizePins,
  togglePin,
} from "./nav-pins";
import { SIDEBAR_PRIMARY } from "./nav-catalog";

test("storage key is versioned", () => {
  assert.equal(PINNED_NAV_KEY, "sol.new.pinnedNav.v1");
});

test("normalize handles slashes, query and hash", () => {
  assert.equal(normalizeNavHref("/gift"), "/gift");
  assert.equal(normalizeNavHref("/gift/"), "/gift");
  assert.equal(normalizeNavHref("gift"), "/gift");
  assert.equal(normalizeNavHref("  /gift?x=1#y "), "/gift");
  assert.equal(normalizeNavHref(""), null);
  assert.equal(normalizeNavHref(42), null);
});

test("primary rail items and unknown hrefs are not pinnable", () => {
  for (const p of SIDEBAR_PRIMARY) assert.equal(isPinnableNavHref(p.href), false, p.href);
  assert.equal(isPinnableNavHref("/does-not-exist"), false);
  assert.equal(isPinnableNavHref("/gift"), true);
});

test("toggle pins and unpins", () => {
  let pins = togglePin([], "/gift");
  assert.deepEqual(pins, ["/gift"]);
  pins = togglePin(pins, "/memes");
  assert.deepEqual(pins, ["/gift", "/memes"]);
  pins = togglePin(pins, "/gift/");
  assert.deepEqual(pins, ["/memes"]);
});

test("toggle ignores unknown and primary hrefs", () => {
  assert.deepEqual(togglePin(["/gift"], "/nope"), ["/gift"]);
  assert.deepEqual(togglePin(["/gift"], "/wallet"), ["/gift"]);
});

test("sanitize dedupes, drops unknown/primary/non-strings, keeps order", () => {
  assert.deepEqual(
    sanitizePins(["/memes", "/gift", "/memes/", "nope", 7, null, "/wallet", "/gift?a=1", "/nft"]),
    ["/memes", "/gift", "/nft"],
  );
  assert.deepEqual(sanitizePins("garbage"), []);
  assert.deepEqual(sanitizePins(null), []);
});

test("max cap is enforced on add and on sanitize", () => {
  const pool = ["/gift", "/memes", "/nft", "/earn", "/stake", "/link", "/news", "/split", "/pos", "/ring"];
  let pins: string[] = [];
  for (const h of pool) pins = togglePin(pins, h);
  assert.equal(pins.length, MAX_PINNED_NAV_ITEMS);
  assert.deepEqual(pins, pool.slice(0, MAX_PINNED_NAV_ITEMS));
  assert.equal(isPinLimitReached(pins), true);
  // unpin still works at the cap, then a new one can be added
  pins = togglePin(pins, pool[0]);
  assert.equal(pins.length, MAX_PINNED_NAV_ITEMS - 1);
  pins = togglePin(pins, "/ring");
  assert.equal(pins[pins.length - 1], "/ring");
  assert.equal(sanitizePins(pool).length, MAX_PINNED_NAV_ITEMS);
});

test("parsePins tolerates corrupt JSON", () => {
  assert.deepEqual(parsePins(null), []);
  assert.deepEqual(parsePins("{bad"), []);
  assert.deepEqual(parsePins('{"a":1}'), []);
  assert.deepEqual(parsePins('["/gift","/zzz","/gift"]'), ["/gift"]);
});

test("pinnedNavEntries resolves labels and icons, skips unknown", () => {
  const e = pinnedNavEntries(["/gift", "/unknown"]);
  assert.equal(e.length, 1);
  assert.equal(e[0].href, "/gift");
  assert.ok(e[0].label.length > 0);
  assert.ok(e[0].icon);
});
