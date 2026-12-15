import { test } from "node:test";
import assert from "node:assert/strict";
import { imageFileFromClipboard, imageFileFromDataTransfer } from "../components/image-drop";

const png = { name: "logo.png", type: "image/png", size: 10 } as unknown as File;
const pdf = { name: "doc.pdf", type: "application/pdf", size: 10 } as unknown as File;

function dt(opts: { files?: unknown[]; items?: { kind: string; type: string; file?: unknown }[]; types?: string[] }) {
  return {
    files: opts.files ?? [],
    types: opts.types ?? [],
    items: (opts.items ?? []).map((i) => ({ kind: i.kind, type: i.type, getAsFile: () => i.file ?? null })),
  } as unknown as DataTransfer;
}

test("drop: picks the image file", () => {
  assert.equal(imageFileFromDataTransfer(dt({ files: [pdf, png] })), png);
});

test("drop: non-image still returned so the page's own validation can reject it", () => {
  assert.equal(imageFileFromDataTransfer(dt({ files: [pdf] })), pdf);
});

test("drop: falls back to items when files is empty", () => {
  assert.equal(imageFileFromDataTransfer(dt({ items: [{ kind: "file", type: "image/png", file: png }] })), png);
});

test("drop: nothing -> null", () => {
  assert.equal(imageFileFromDataTransfer(dt({})), null);
  assert.equal(imageFileFromDataTransfer(null), null);
});

test("paste: screenshot / copied image item", () => {
  assert.equal(
    imageFileFromClipboard(dt({ items: [{ kind: "string", type: "text/html" }, { kind: "file", type: "image/png", file: png }] })),
    png,
  );
});

test("paste: text only is ignored", () => {
  assert.equal(imageFileFromClipboard(dt({ items: [{ kind: "string", type: "text/plain" }] })), null);
});

test("paste: image URL text is ignored (no fetching)", () => {
  assert.equal(imageFileFromClipboard(dt({ items: [{ kind: "string", type: "text/plain" }], files: [] })), null);
});
