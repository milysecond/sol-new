/** Meme → NFT / Token handoff tests (pure; injectable storage). Run: npm run test:meme-handoff */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEME_HANDOFF_KEY,
  MEME_HANDOFF_TTL_MS,
  MEME_HANDOFF_MAX_CHARS,
  MEME_HANDOFF_ROUTES,
  isSupportedMemeDataUrl,
  titleCaseCaption,
  suggestMemeName,
  suggestMemeSymbol,
  memeDescription,
  buildMemeHandoff,
  parseMemeHandoff,
  saveMemeHandoff,
  readMemeHandoff,
  clearMemeHandoff,
  memeDataUrlToFile,
} from "./meme-handoff";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const T0 = 1_800_000_000_000;

function memStorage(initial?: string) {
  const m = new Map<string, string>();
  if (initial !== undefined) m.set(MEME_HANDOFF_KEY, initial);
  return {
    m,
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
  };
}

test("routes point at /nft and /create with ?from=meme", () => {
  assert.equal(MEME_HANDOFF_ROUTES.nft, "/nft?from=meme");
  assert.equal(MEME_HANDOFF_ROUTES.token, "/create?from=meme");
});

test("isSupportedMemeDataUrl accepts png/jpeg/webp base64, rejects others", () => {
  assert.equal(isSupportedMemeDataUrl(PNG), true);
  assert.equal(isSupportedMemeDataUrl("data:image/jpeg;base64,/9j/4AAQ"), true);
  assert.equal(isSupportedMemeDataUrl("data:image/webp;base64,UklGRg=="), true);
  assert.equal(isSupportedMemeDataUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
  assert.equal(isSupportedMemeDataUrl("https://example.com/a.png"), false);
  assert.equal(isSupportedMemeDataUrl("data:text/html;base64,PGI+"), false);
  assert.equal(isSupportedMemeDataUrl(undefined), false);
  const big = "data:image/png;base64," + "A".repeat(MEME_HANDOFF_MAX_CHARS);
  assert.equal(isSupportedMemeDataUrl(big), false);
});

test("titleCaseCaption", () => {
  assert.equal(titleCaseCaption("ROSE IS BLACK"), "Rose Is Black");
  assert.equal(titleCaseCaption("KUNOICHI-CAT"), "Kunoichi-Cat");
});

test("suggestMemeName joins short captions, falls back to first / template", () => {
  assert.equal(suggestMemeName(["ROSE", "IS BLACK"]), "Rose · Is Black");
  assert.equal(suggestMemeName(["Kunoichi"]), "Kunoichi");
  const long = "a very long caption that definitely exceeds thirty two characters";
  assert.equal(suggestMemeName([long, "second"]).length <= 32, true);
  assert.equal(suggestMemeName([], "Drake Hotline Bling"), "Drake Hotline Bling");
  assert.equal(suggestMemeName(["  ", ""], ""), "");
  assert.equal(suggestMemeName(["multi\n  line   text"]), "multi line text");
});

test("suggestMemeSymbol", () => {
  assert.equal(suggestMemeSymbol("Rose Is Black"), "RIB");
  assert.equal(suggestMemeSymbol("Kunoichi"), "KUNOICHI");
  assert.equal(suggestMemeSymbol(""), "");
  assert.equal(suggestMemeSymbol("!!!"), "");
  assert.equal(suggestMemeSymbol("One Two Three Four Five Six Seven").length <= 10, true);
  assert.match(suggestMemeSymbol("café über"), /^[A-Z0-9]+$/);
});

test("memeDescription", () => {
  assert.equal(memeDescription(["Rose is black"], "Distracted"), "Rose is black — Distracted meme made on sol.new/memes");
  assert.equal(memeDescription(["a", "b"], "Uploaded image"), "a / b — meme made on sol.new/memes");
  assert.equal(memeDescription([], "Drake"), "Drake meme made on sol.new/memes");
  assert.equal(memeDescription([]), "Meme made on sol.new/memes");
});

test("buildMemeHandoff normalises fields and derives symbol", () => {
  const h = buildMemeHandoff({ target: "nft", image: PNG, name: "  Rose   Is Black ", description: "d", now: T0 });
  assert.ok(h);
  assert.equal(h!.v, 1);
  assert.equal(h!.target, "nft");
  assert.equal(h!.name, "Rose Is Black");
  assert.equal(h!.symbol, "RIB");
  assert.equal(h!.mime, "image/png");
  assert.equal(h!.createdAt, T0);
  const jpg = buildMemeHandoff({ target: "token", image: "data:image/jpg;base64,/9j/4AAQ", name: "X", symbol: "abc" });
  assert.equal(jpg!.mime, "image/jpeg");
  assert.equal(jpg!.symbol, "ABC");
  assert.equal(buildMemeHandoff({ target: "nft", image: "nope" }), null);
});

test("parseMemeHandoff round-trips and rejects bad/expired payloads", () => {
  const h = buildMemeHandoff({ target: "token", image: PNG, name: "Kunoichi", now: T0 })!;
  const raw = JSON.stringify(h);
  assert.deepEqual(parseMemeHandoff(raw, T0 + 1000), h);
  assert.equal(parseMemeHandoff(null), null);
  assert.equal(parseMemeHandoff("{not json"), null);
  assert.equal(parseMemeHandoff(JSON.stringify({ ...h, v: 2 }), T0), null);
  assert.equal(parseMemeHandoff(JSON.stringify({ ...h, target: "other" }), T0), null);
  assert.equal(parseMemeHandoff(JSON.stringify({ ...h, image: "http://x/y.png" }), T0), null);
  assert.equal(parseMemeHandoff(raw, T0 + MEME_HANDOFF_TTL_MS + 1), null);
  assert.ok(parseMemeHandoff(raw, T0 + MEME_HANDOFF_TTL_MS));
  assert.equal(parseMemeHandoff(raw, T0 - 120_000), null); // far-future createdAt
});

test("save/read: requires ?from=meme, matches target, survives target switch", () => {
  const s = memStorage();
  const h = buildMemeHandoff({ target: "token", image: PNG, name: "Kunoichi", now: T0 })!;
  assert.equal(saveMemeHandoff(h, s), true);
  assert.deepEqual(readMemeHandoff("token", { storage: s, search: "?from=meme", now: T0 + 5 }), h);
  assert.ok(readMemeHandoff("token", { storage: s, search: "?type=flat&from=meme", now: T0 + 5 }));
  assert.equal(readMemeHandoff("token", { storage: s, search: "", now: T0 + 5 }), null);
  assert.ok(s.m.has(MEME_HANDOFF_KEY), "missing param must not clear the payload");
  assert.equal(readMemeHandoff("nft", { storage: s, search: "?from=meme", now: T0 + 5 }), null);
  assert.ok(readMemeHandoff("token", { storage: s, requireParam: false, now: T0 + 5 }));
});

test("read clears expired or corrupt payloads; clearMemeHandoff removes", () => {
  const h = buildMemeHandoff({ target: "nft", image: PNG, name: "A", now: T0 })!;
  const expired = memStorage(JSON.stringify(h));
  assert.equal(readMemeHandoff("nft", { storage: expired, search: "?from=meme", now: T0 + MEME_HANDOFF_TTL_MS + 1 }), null);
  assert.equal(expired.m.has(MEME_HANDOFF_KEY), false);
  const corrupt = memStorage("{bad");
  assert.equal(readMemeHandoff("nft", { storage: corrupt, search: "?from=meme" }), null);
  assert.equal(corrupt.m.has(MEME_HANDOFF_KEY), false);
  const s = memStorage(JSON.stringify(h));
  clearMemeHandoff(s);
  assert.equal(s.m.has(MEME_HANDOFF_KEY), false);
});

test("storage failures are handled gracefully", () => {
  const full = { getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); }, removeItem: () => {} };
  const h = buildMemeHandoff({ target: "nft", image: PNG, now: T0 })!;
  assert.equal(saveMemeHandoff(h, full), false);
  assert.equal(saveMemeHandoff(h, null), false);
  assert.equal(readMemeHandoff("nft", { storage: null }), null);
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => {}, removeItem: () => { throw new Error("blocked"); } };
  assert.equal(readMemeHandoff("nft", { storage: broken }), null);
  clearMemeHandoff(broken);
  clearMemeHandoff(null);
});

test("memeDataUrlToFile produces a File with the right type and name", async () => {
  const f = memeDataUrlToFile(PNG, "Rose Is Black");
  assert.ok(f);
  assert.equal(f!.type, "image/png");
  assert.equal(f!.name, "Rose-Is-Black.png");
  const buf = new Uint8Array(await f!.arrayBuffer());
  assert.deepEqual(Array.from(buf.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
  const j = memeDataUrlToFile("data:image/jpg;base64,/9j/4AAQ", "");
  assert.equal(j!.type, "image/jpeg");
  assert.equal(j!.name, "meme.jpg");
  assert.equal(memeDataUrlToFile("not a data url"), null);
});
