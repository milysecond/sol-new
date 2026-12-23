/** Meme export helper tests (iOS Download/Copy fix). Run: npm run test:memes-export */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dataUrlToBlob, isAbortError, isIOSDevice, isMobileDevice } from "./memes/exportImage";

const PNG_1x1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("dataUrlToBlob decodes base64 PNG without fetch", async () => {
  const blob = dataUrlToBlob(PNG_1x1);
  assert.equal(blob.type, "image/png");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("dataUrlToBlob decodes plain (non-base64) data URLs", async () => {
  const blob = dataUrlToBlob("data:text/plain,hello%20world");
  assert.equal(blob.type, "text/plain");
  assert.equal(await blob.text(), "hello world");
});

test("dataUrlToBlob rejects non data URLs", () => {
  assert.throws(() => dataUrlToBlob("https://sol.new/x.png"));
});

test("detects iOS devices incl. iPadOS desktop UA", () => {
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/130" }), true);
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 5 }), true);
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0 }), false);
  assert.equal(isIOSDevice({ userAgent: "Mozilla/5.0 (Windows NT 10.0)" }), false);
});

test("detects mobile devices", () => {
  assert.equal(isMobileDevice({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile" }), true);
  assert.equal(isMobileDevice({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }), true);
  assert.equal(isMobileDevice({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130" }), false);
});

test("AbortError is treated as user cancel", () => {
  const e = new Error("cancelled");
  e.name = "AbortError";
  assert.equal(isAbortError(e), true);
  assert.equal(isAbortError(new Error("nope")), false);
  assert.equal(isAbortError(null), false);
});
