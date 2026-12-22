/** 404 "Not Funded" page render tests. Run: npm run test:404 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NotFunded404, NOT_FUNDED_QUIPS } from "@/components/NotFunded404";

const html = renderToStaticMarkup(<NotFunded404 />);
const root = path.resolve(__dirname, "..", "..");

test('renders the "404 Not Funded" headline', () => {
  assert.match(html, /<h1[^>]*>/);
  const h1 = html.slice(html.indexOf("<h1"), html.indexOf("</h1>"));
  const text = h1.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  assert.equal(text, "404 Not Funded");
});

test("links to Launch a token (/create) and Home (/)", () => {
  assert.match(html, /<a[^>]*href="\/create"[^>]*>[\s\S]*?Launch a token/);
  assert.match(html, /<a[^>]*href="\/"[^>]*>[\s\S]*?Home/);
});

test("shows the interactive Shake wallet gag and empty balance", () => {
  assert.match(html, /Shake wallet/);
  assert.match(html, /aria-label="Shake the empty wallet"/);
  assert.match(html, /0\.000000 SOL/);
});

test("respects reduced-motion preferences", () => {
  assert.match(html, /prefers-reduced-motion: reduce/);
});

test("quips are present and witty", () => {
  assert.ok(NOT_FUNDED_QUIPS.length >= 4);
  assert.ok(NOT_FUNDED_QUIPS.some((q) => /lamports/i.test(q)));
});

test("not-found route uses the component and sets 404 Not Funded metadata + OG", () => {
  const src = readFileSync(path.join(root, "src/app/not-found.tsx"), "utf8");
  assert.match(src, /NotFunded404/);
  assert.match(src, /404 Not Funded — sol\.new/);
  assert.match(src, /https:\/\/sol\.new\/og\/not-funded/);
  const og = readFileSync(path.join(root, "src/app/og/not-funded/route.tsx"), "utf8");
  assert.match(og, /404 Not Funded/);
});
