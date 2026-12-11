/** Back-navigation helper tests (pure; stubs window/document). Run: npm run test:back-nav */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BACK_FALLBACK, canGoBackInApp, goBack, isHomePath, markInAppNavigation } from "./back-nav";

function stubBrowser(historyLength: number, referrer: string) {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = { history: { length: historyLength }, location: { origin: "https://sol.new" } };
  g.document = { referrer };
}
function unstub() {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g.window;
  delete g.document;
}
function fakeRouter() {
  const calls: string[] = [];
  return { calls, back: () => calls.push("back"), push: (h: string) => calls.push(`push:${h}`) };
}

test("home-equivalent routes get no back control; everything else does", () => {
  for (const p of ["/", "/home", "/welcome", "/onboard", "/wallet", "/wallet/get", "/home/"]) {
    assert.equal(isHomePath(p), true, p);
  }
  for (const p of ["/create", "/token/abc", "/poap/xyz", "/gift", "/draw/1", "/wallet/send", "/swap", "/id/sal"]) {
    assert.equal(isHomePath(p), false, p);
  }
});

test("direct landing (no in-app history, external/empty referrer) falls back to /", () => {
  stubBrowser(2, "https://t.co/abc");
  const r = fakeRouter();
  goBack(r);
  assert.deepEqual(r.calls, [`push:${BACK_FALLBACK}`]);
  unstub();
});

test("single-entry history falls back to / even after a client nav", () => {
  stubBrowser(1, "");
  markInAppNavigation();
  assert.equal(canGoBackInApp(), false);
  unstub();
});

test("same-origin referrer or an in-app navigation uses router.back()", () => {
  stubBrowser(3, "https://sol.new/gift");
  const r = fakeRouter();
  goBack(r);
  assert.deepEqual(r.calls, ["back"]);
  stubBrowser(3, "https://t.co/abc");
  markInAppNavigation();
  const r2 = fakeRouter();
  goBack(r2);
  assert.deepEqual(r2.calls, ["back"]);
  unstub();
});
