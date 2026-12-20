import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseLookupHandle,
  parseFxProfileResponse,
  parseXApiUserResponse,
  parseVxProfileResponse,
} from "@/lib/x-handle-lookup";

describe("X handle lookup validation & normalization", () => {
  it("normalizes @, casing, whitespace and pasted profile URLs", () => {
    assert.equal(parseLookupHandle("@ElonMusk"), "elonmusk");
    assert.equal(parseLookupHandle("  elonmusk "), "elonmusk");
    assert.equal(parseLookupHandle("https://x.com/elonmusk"), "elonmusk");
    assert.equal(parseLookupHandle("https://twitter.com/@NASA/status/1"), "nasa");
    assert.equal(parseLookupHandle("x.com/jack"), "jack");
  });

  it("rejects invalid handles", () => {
    assert.equal(parseLookupHandle(""), null);
    assert.equal(parseLookupHandle("@"), null);
    assert.equal(parseLookupHandle("bad-handle"), null);
    assert.equal(parseLookupHandle("1234567890123456"), null);
    assert.equal(parseLookupHandle(null), null);
  });
});

describe("FxTwitter profile response parsing", () => {
  const elon = {
    code: 200,
    message: "OK",
    user: {
      screen_name: "elonmusk",
      id: "44196397",
      followers: 239256207,
      name: "Elon Musk",
      description: "http://Terafab.AI",
      avatar_url: "https://pbs.twimg.com/profile_images/1/abc_normal.jpg",
      verification: { verified: true, verified_at: null, type: "individual" },
    },
  };

  it("maps a found profile with avatar, verified and followers", () => {
    const r = parseFxProfileResponse(200, elon, "elonmusk");
    assert.equal(r.status, "found");
    if (r.status !== "found") return;
    assert.equal(r.profile.screenName, "elonmusk");
    assert.equal(r.profile.name, "Elon Musk");
    assert.equal(r.profile.verified, true);
    assert.equal(r.profile.followers, 239256207);
    assert.equal(r.profile.avatarUrl, "https://pbs.twimg.com/profile_images/1/abc_200x200.jpg");
  });

  it("keeps exact X casing", () => {
    const r = parseFxProfileResponse(200, { code: 200, user: { ...elon.user, screen_name: "NASA", name: "NASA" } }, "nasa");
    assert.equal(r.status, "found");
    if (r.status === "found") assert.equal(r.profile.screenName, "NASA");
  });

  it("returns not_found on HTTP 404 or code 404", () => {
    assert.deepEqual(parseFxProfileResponse(404, { code: 404, message: "User not found" }, "zzqqxx9"), {
      status: "not_found",
      handle: "zzqqxx9",
    });
    assert.equal(parseFxProfileResponse(200, { code: 404 }, "zzqqxx9").status, "not_found");
  });

  it("returns unavailable on upstream errors, redirects, or mismatched accounts", () => {
    assert.equal(parseFxProfileResponse(500, null, "elonmusk").status, "unavailable");
    assert.equal(parseFxProfileResponse(302, null, "elonmusk").status, "unavailable");
    assert.equal(parseFxProfileResponse(429, {}, "elonmusk").status, "unavailable");
    assert.equal(
      parseFxProfileResponse(200, { code: 200, user: { ...elon.user, screen_name: "someoneelse" } }, "elonmusk").status,
      "unavailable",
    );
  });

  it("drops avatar URLs that are not https twimg.com", () => {
    const r = parseFxProfileResponse(200, { code: 200, user: { ...elon.user, avatar_url: "https://evil.example/a.png" } }, "elonmusk");
    if (r.status === "found") assert.equal(r.profile.avatarUrl, null);
    else assert.fail("expected found");
  });
});

describe("X API v2 fallback parsing", () => {
  it("maps data and detects not found", () => {
    const r = parseXApiUserResponse(200, { data: { id: "12", name: "jack", username: "jack", verified: true, public_metrics: { followers_count: 5 } } }, "jack");
    assert.equal(r.status, "found");
    assert.equal(parseXApiUserResponse(200, { errors: [{ title: "Not Found Error" }] }, "nope").status, "not_found");
    assert.equal(parseXApiUserResponse(503, null, "jack").status, "unavailable");
  });
});

describe("vxTwitter fallback parsing", () => {
  it("maps a found profile and keeps exact casing", () => {
    const r = parseVxProfileResponse(200, {
      id: 11348282,
      name: "NASA",
      screen_name: "NASA",
      profile_image_url: "https://pbs.twimg.com/profile_images/1/n_normal.jpg",
      followers_count: 92015920,
      description: "Making the seemingly impossible, possible.",
    }, "nasa");
    assert.equal(r.status, "found");
    if (r.status !== "found") return;
    assert.equal(r.profile.screenName, "NASA");
    assert.equal(r.profile.id, "11348282");
    assert.equal(r.profile.followers, 92015920);
    assert.equal(r.profile.avatarUrl, "https://pbs.twimg.com/profile_images/1/n_200x200.jpg");
    assert.equal(r.profile.verified, false);
  });

  it("treats vxTwitter errors and mismatched accounts as unavailable (never a confirmed not_found)", () => {
    assert.equal(parseVxProfileResponse(500, { error: "Extract error" }, "zzqqxx9").status, "unavailable");
    assert.equal(parseVxProfileResponse(200, { screen_name: "other" }, "nasa").status, "unavailable");
  });
});

describe("Pasted X / Twitter URL parsing", () => {
  it("extracts the username from profile, tweet and mobile URLs", async () => {
    const { normalizeXHandle, parseXHandleInput } = await import("@/lib/x-gifts");
    assert.equal(normalizeXHandle("https://x.com/priyansh_ptl18?s=11"), "priyansh_ptl18");
    assert.equal(normalizeXHandle("https://www.x.com/priyansh_ptl18/"), "priyansh_ptl18");
    assert.equal(normalizeXHandle("https://twitter.com/priyansh_ptl18/status/2134534703449600006?s=20"), "priyansh_ptl18");
    assert.equal(normalizeXHandle("https://mobile.x.com/elonmusk?t=abc"), "elonmusk");
    assert.equal(normalizeXHandle("https://mobile.twitter.com/elonmusk"), "elonmusk");
    assert.equal(normalizeXHandle("x.com/elonmusk"), "elonmusk");
    assert.equal(normalizeXHandle("@elonmusk"), "elonmusk");
    assert.equal(normalizeXHandle("https://x.com/@NASA"), "nasa");
    // Input casing preserved for the UI cleaner
    assert.deepEqual(parseXHandleInput("https://x.com/NASA?s=20"), { handle: "NASA", fromUrl: true });
    // Lookup query parser shares the same rules
    assert.equal(parseLookupHandle("https://twitter.com/priyansh_ptl18/status/2134534703449600006?s=20"), "priyansh_ptl18");
  });

  it("rejects reserved X paths and non-X URLs", async () => {
    const { normalizeXHandle, parseXHandleInput } = await import("@/lib/x-gifts");
    for (const u of [
      "https://x.com/home",
      "x.com/i/flow/login",
      "https://x.com/search?q=sol",
      "https://twitter.com/explore",
      "https://x.com/settings",
      "https://x.com/intent/tweet?text=hi",
    ]) {
      assert.equal(normalizeXHandle(u), null, u);
    }
    assert.equal(parseXHandleInput("https://x.com/home").fromUrl, true);
    assert.equal(normalizeXHandle("https://example.com/elonmusk"), null);
    assert.equal(normalizeXHandle("https://x.com/"), null);
  });
});
