import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSocialLink } from "./social-link-normalize";

test("X: bare handles and @handles", () => {
  assert.equal(normalizeSocialLink("twitter", "name"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "@name"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "  @sol_new  "), "https://x.com/sol_new");
});

test("X: full URLs are canonicalized", () => {
  assert.equal(normalizeSocialLink("twitter", "https://x.com/name"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "https://twitter.com/name"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "http://www.twitter.com/@name/"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "x.com/name"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "twitter.com/name/?s=20&t=abc"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "https://mobile.twitter.com/name#top"), "https://x.com/name");
  assert.equal(normalizeSocialLink("twitter", "https://x.com/name/status/123"), "https://x.com/name/status/123");
});

test("Telegram: bare handles and @handles", () => {
  assert.equal(normalizeSocialLink("telegram", "name"), "https://t.me/name");
  assert.equal(normalizeSocialLink("telegram", "@name"), "https://t.me/name");
});

test("Telegram: full URLs are canonicalized", () => {
  assert.equal(normalizeSocialLink("telegram", "https://t.me/name"), "https://t.me/name");
  assert.equal(normalizeSocialLink("telegram", "t.me/name/"), "https://t.me/name");
  assert.equal(normalizeSocialLink("telegram", "https://telegram.me/name?start=1"), "https://t.me/name");
  assert.equal(normalizeSocialLink("telegram", "https://t.me/@name"), "https://t.me/name");
  assert.equal(normalizeSocialLink("telegram", "https://t.me/+AbCdEf"), "https://t.me/+AbCdEf");
});

test("empty, prefixes and unrelated values", () => {
  assert.equal(normalizeSocialLink("twitter", ""), "");
  assert.equal(normalizeSocialLink("twitter", "   "), "");
  assert.equal(normalizeSocialLink("twitter", "@"), "");
  assert.equal(normalizeSocialLink("twitter", "https://x.com/"), "https://x.com/");
  assert.equal(normalizeSocialLink("telegram", "https://t.me/"), "https://t.me/");
  assert.equal(normalizeSocialLink("twitter", "https://example.com/name"), "https://example.com/name");
  assert.equal(normalizeSocialLink("twitter", "not a handle!"), "not a handle!");
});
