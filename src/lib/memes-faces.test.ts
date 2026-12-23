/** Face display ordering tests. Run: npm run test:memes-faces */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FACES, sortFaces } from "./memes/faces";

test("pins all then original, rest A–Z by label", () => {
  const out = sortFaces(DEFAULT_FACES).map((f) => f.id);
  assert.deepEqual(out.slice(0, 2), ["all", "original"]);
  const labels = sortFaces(DEFAULT_FACES).slice(2).map((f) => f.label);
  const expected = [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  assert.deepEqual(labels, expected);
  assert.equal(out.length, DEFAULT_FACES.length);
});

test("case-insensitive and ignores input order", () => {
  const input = [
    { id: "zuck", label: "zuck" },
    { id: "original", label: "Original" },
    { id: "ansem", label: "Ansem" },
    { id: "all", label: "All" },
    { id: "cz", label: "CZ" },
  ];
  assert.deepEqual(sortFaces(input).map((f) => f.id), ["all", "original", "ansem", "cz", "zuck"]);
});

test("works without all (face picker variants use face key)", () => {
  const variants = [
    { face: "trump", label: "Trump" },
    { face: "original", label: "Original" },
    { face: "alessandro", label: "Alessandro" },
    { face: "jackma", label: "Jack Ma" },
  ];
  assert.deepEqual(sortFaces(variants).map((v) => v.face), ["original", "alessandro", "jackma", "trump"]);
});

test("falls back to id when label missing, does not mutate input", () => {
  const input = [{ id: "zeta" }, { id: "alpha" }, { id: "beta", label: "" }];
  const copy = JSON.stringify(input);
  assert.deepEqual(sortFaces(input).map((f) => f.id), ["alpha", "beta", "zeta"]);
  assert.equal(JSON.stringify(input), copy);
});

test("handles missing original", () => {
  assert.deepEqual(sortFaces([{ id: "all", label: "All" }, { id: "b", label: "B" }, { id: "a", label: "A" }]).map((f) => f.id), ["all", "a", "b"]);
  assert.deepEqual(sortFaces([]), []);
});
