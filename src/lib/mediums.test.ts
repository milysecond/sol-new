/**
 * Audit M-1..M-9 unit tests (pure helpers; no DB, no network). Run: npm run test:mediums
 * M-3 (sponsor ATA rule) lives in sponsor-policy.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ed25519 } from "@noble/curves/ed25519";
import { clientIpFrom, normalizeIpForRateLimit } from "./client-ip";
import { isSafeFetchUrl, safeFetchJson, unsafeUrlReason } from "./safe-fetch";
import { isAllowedPushEndpoint, isApnsToken, isPushKey, normalizeTopics } from "./push-endpoint";
import { canonicalUpdates, metadataUpdateMessage, normalizeHttpsUrl, validateMetadataUpdates } from "./metadata-update";
import { SITE_CSP, applySiteSecurityHeaders, PERMISSIONS_POLICY } from "./csp";
import { TtlCache } from "./ttl-cache";

// ── M-9: IPv6 /64 normalization ──────────────────────────────────────────
test("M-9: IPv6 addresses in one /64 share a rate-limit key", () => {
  const a = normalizeIpForRateLimit("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
  const b = normalizeIpForRateLimit("2001:0db8:0001:0002:0:0:0:1");
  assert.equal(a, "2001:db8:1:2::/64");
  assert.equal(a, b);
  assert.notEqual(a, normalizeIpForRateLimit("2001:db8:1:3::1"));
  assert.equal(normalizeIpForRateLimit("::1"), "0:0:0:0::/64");
});
test("M-9: IPv4 and IPv4-mapped IPv6 collapse to the IPv4 address", () => {
  assert.equal(normalizeIpForRateLimit("1.2.3.4"), "1.2.3.4");
  assert.equal(normalizeIpForRateLimit("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(normalizeIpForRateLimit("[2001:db8::5]"), "2001:db8:0:0::/64");
});
test("M-2/M-9: clientIpFrom trusts only cf-connecting-ip", () => {
  const h = new Headers({ "x-forwarded-for": "9.9.9.9", "x-real-ip": "8.8.8.8" });
  assert.equal(clientIpFrom(h), "no-cf-ip");
  h.set("cf-connecting-ip", "2a00:1450:4009:81f::200e");
  assert.equal(clientIpFrom(h), "2a00:1450:4009:81f::/64");
});

// ── M-5: SSRF-safe fetch ─────────────────────────────────────────────────
test("M-5: safe-fetch rejects non-https, private, loopback, metadata and IP-literal hosts", () => {
  for (const u of [
    "http://example.com/a.json",
    "file:///etc/passwd",
    "https://localhost/x",
    "https://127.0.0.1/x",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.1/",
    "https://[::1]/",
    "https://[fd00::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://2130706433/",
    "https://0x7f.1/",
    "https://metadata.google.internal/",
    "https://foo.local/",
    "https://user:pw@example.com/",
    "https://example.com:8443/",
    "https://8.8.8.8/",
    "https://intranet/",
  ]) {
    assert.equal(isSafeFetchUrl(u), false, `${u} should be blocked (${unsafeUrlReason(u)})`);
  }
  for (const u of ["https://arweave.net/abc", "https://gateway.irys.xyz/abc", "https://ipfs.io/ipfs/Qm"]) {
    assert.equal(isSafeFetchUrl(u), true, u);
  }
});

function mockFetch(routes: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = routes[url];
    if (!r) throw new Error("unexpected " + url);
    return r();
  }) as unknown as typeof fetch;
  return { f, calls };
}

test("M-5: safe-fetch follows redirects manually and re-validates each hop", async () => {
  const ok = mockFetch({
    "https://arweave.net/x": () => new Response(null, { status: 302, headers: { location: "https://abc.arweave.net/x" } }),
    "https://abc.arweave.net/x": () => Response.json({ image: "https://i" }),
  });
  assert.deepEqual(await safeFetchJson("https://arweave.net/x", { fetchImpl: ok.f }), { image: "https://i" });
  assert.equal(ok.calls[0]!.init?.redirect, "manual");

  const evil = mockFetch({
    "https://evil.example/x": () => new Response(null, { status: 301, headers: { location: "http://169.254.169.254/" } }),
  });
  assert.equal(await safeFetchJson("https://evil.example/x", { fetchImpl: evil.f }), null);
  assert.equal(evil.calls.length, 1);
});

test("M-5: safe-fetch enforces the byte cap while streaming (and via content-length)", async () => {
  const big = "x".repeat(70 * 1024);
  const m = mockFetch({
    "https://a.example/big": () => new Response(new Blob([`{"a":"${big}"}`]).stream()),
    "https://a.example/len": () => new Response("{}", { headers: { "content-length": String(1 << 20) } }),
    "https://a.example/small": () => Response.json({ ok: 1 }),
    "https://a.example/bad": () => new Response("not json"),
  });
  assert.equal(await safeFetchJson("https://a.example/big", { fetchImpl: m.f }), null);
  assert.equal(await safeFetchJson("https://a.example/len", { fetchImpl: m.f }), null);
  assert.deepEqual(await safeFetchJson("https://a.example/small", { fetchImpl: m.f }), { ok: 1 });
  assert.equal(await safeFetchJson("https://a.example/bad", { fetchImpl: m.f }), null);
});

// ── M-5: push subscription validation ────────────────────────────────────
test("M-5: push endpoints must be https on a known push service", () => {
  assert.ok(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"));
  assert.ok(isAllowedPushEndpoint("https://web.push.apple.com/QW"));
  assert.ok(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"));
  assert.ok(isAllowedPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=1"));
  for (const bad of [
    "http://fcm.googleapis.com/x",
    "https://evil.com/x",
    "https://fcm.googleapis.com.evil.com/x",
    "https://notify.windows.com/x",
    "https://169.254.169.254/",
    42,
  ]) {
    assert.equal(isAllowedPushEndpoint(bad), false, String(bad));
  }
  assert.ok(isApnsToken("a".repeat(64)));
  assert.equal(isApnsToken("https://x"), false);
  assert.ok(isPushKey("BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM"));
  assert.equal(isPushKey("<script>"), false);
  assert.equal(normalizeTopics("tx, LAUNCH,<x>,tx"), "tx,launch");
  assert.equal(normalizeTopics(undefined), "tx,launch");
});

// ── M-6: signed metadata edits ───────────────────────────────────────────
test("M-6: signed message binds the exact updates (key order independent)", async () => {
  const a = await metadataUpdateMessage("Mint1", 1, { website: "https://a.com", description: "hi" });
  const b = await metadataUpdateMessage("Mint1", 1, { description: "hi", website: "https://a.com" });
  const c = await metadataUpdateMessage("Mint1", 1, { description: "hi", website: "https://evil.com" });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^sol\.new:update-metadata:v2:Mint1:1:[0-9a-f]{64}$/);
  assert.equal(canonicalUpdates({ zzz: "x", image: null }), '{"image":null}');
});

test("M-6: a signature over one payload does not verify for a modified payload", async () => {
  const sk = ed25519.utils.randomPrivateKey();
  const pk = ed25519.getPublicKey(sk);
  const good = { description: "real" };
  const msg = new TextEncoder().encode(await metadataUpdateMessage("M", 5, good));
  const sig = ed25519.sign(msg, sk);
  assert.ok(ed25519.verify(sig, msg, pk));
  const tampered = new TextEncoder().encode(await metadataUpdateMessage("M", 5, { description: "real", website: "https://phish.example" }));
  assert.equal(ed25519.verify(sig, tampered, pk), false);
  const legacy = new TextEncoder().encode("sol.new:update-metadata:M:5");
  assert.equal(ed25519.verify(sig, legacy, pk), false);
});

test("M-6: URL fields accept only https (or @handles for socials)", () => {
  assert.equal(normalizeHttpsUrl("example.com"), "https://example.com/");
  assert.equal(normalizeHttpsUrl("javascript:alert(1)"), null);
  assert.equal(normalizeHttpsUrl("http://example.com"), null);
  assert.equal(normalizeHttpsUrl("data:text/html,x"), null);
  const ok = validateMetadataUpdates({ website: "sol.new", twitter: "@soldotnew", telegram: "t.me/sol", discord: "discord.gg/sol", image: null, name: "LOCKED" });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.updates.discord, "https://discord.gg/sol");
    assert.equal(ok.updates.website, "https://sol.new/");
    assert.equal(ok.updates.twitter, "@soldotnew");
    assert.equal(ok.updates.telegram, "https://t.me/sol");
    assert.equal(ok.updates.image, null);
    assert.equal("name" in ok.updates, false);
  }
  for (const bad of [{ website: "javascript:alert(1)" }, { image: "http://x.com/a.png" }, { twitter: "javascript:alert(1)" }, { description: 5 }]) {
    assert.equal(validateMetadataUpdates(bad as Record<string, unknown>).ok, false, JSON.stringify(bad));
  }
});

// ── M-4: security headers ────────────────────────────────────────────────
test("M-4: site headers are added without clobbering stricter wallet values", () => {
  const site = new Headers();
  applySiteSecurityHeaders(site);
  assert.equal(site.get("X-Frame-Options"), "DENY");
  assert.equal(site.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(site.get("Strict-Transport-Security")!, /includeSubDomains/);
  assert.equal(site.get("Permissions-Policy"), PERMISSIONS_POLICY);
  assert.match(PERMISSIONS_POLICY, /camera=\(self\)/);
  assert.match(PERMISSIONS_POLICY, /microphone=\(self\)/);
  assert.equal(site.get("Content-Security-Policy"), SITE_CSP);
  assert.match(SITE_CSP, /frame-ancestors 'none'/);
  assert.match(SITE_CSP, /object-src 'none'/);

  const wallet = new Headers({ "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'self'" });
  applySiteSecurityHeaders(wallet);
  assert.equal(wallet.get("Referrer-Policy"), "no-referrer");
  assert.equal(wallet.get("Content-Security-Policy"), "default-src 'self'");
  assert.equal(wallet.get("X-Frame-Options"), "DENY");
});

// ── M-8: TTL cache ───────────────────────────────────────────────────────
test("M-8: TtlCache dedupes reads within the TTL and drops failures", async () => {
  const c = new TtlCache<number>(1000);
  let n = 0;
  const load = async () => ++n;
  assert.equal(await c.get("k", load, 0), 1);
  assert.equal(await c.get("k", load, 500), 1);
  assert.equal(await c.get("k", load, 1500), 2);
  await assert.rejects(c.get("e", async () => { throw new Error("x"); }, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await c.get("e", async () => 7, 1), 7);
});
