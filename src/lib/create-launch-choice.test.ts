import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_CREATE_LAUNCH_CHOICE,
  createLaunchHref,
  resolveCreateLaunchChoice,
} from "./create-launch-choice";

const root = path.resolve(__dirname, "..", "..");
const src = (f: string) => readFileSync(path.join(root, f), "utf8");

test("/create defaults to Curve when there is no query param", () => {
  assert.equal(DEFAULT_CREATE_LAUNCH_CHOICE, "curve");
  assert.equal(resolveCreateLaunchChoice(undefined), "curve");
  assert.equal(resolveCreateLaunchChoice(null), "curve");
  assert.equal(resolveCreateLaunchChoice({}), "curve");
  assert.equal(resolveCreateLaunchChoice(new URLSearchParams("")), "curve");
  assert.equal(resolveCreateLaunchChoice({ type: "" }), "curve");
  assert.equal(resolveCreateLaunchChoice({ type: "nonsense" }), "curve");
  assert.equal(resolveCreateLaunchChoice({ mode: "coin" }), "curve");
});

test("/create deep links select Flat and Fair via ?type= or ?mode=", () => {
  assert.equal(resolveCreateLaunchChoice({ type: "flat" }), "flat");
  assert.equal(resolveCreateLaunchChoice({ type: "FLAT" }), "flat");
  assert.equal(resolveCreateLaunchChoice({ type: " fair " }), "fair");
  assert.equal(resolveCreateLaunchChoice({ mode: "flat" }), "flat");
  assert.equal(resolveCreateLaunchChoice({ mode: "fair" }), "fair");
  assert.equal(resolveCreateLaunchChoice({ type: "curve" }), "curve");
  assert.equal(resolveCreateLaunchChoice({ mode: "curve" }), "curve");
  assert.equal(resolveCreateLaunchChoice({ type: ["flat", "fair"] }), "flat");
  assert.equal(resolveCreateLaunchChoice({ type: "bogus", mode: "fair" }), "fair");
  assert.equal(resolveCreateLaunchChoice({ type: "fair", mode: "flat" }), "fair");
  assert.equal(resolveCreateLaunchChoice(new URLSearchParams("type=flat")), "flat");
  assert.equal(resolveCreateLaunchChoice(new URLSearchParams("mode=fair&cluster=devnet")), "fair");
});

test("canonical /create hrefs round-trip to the same launch flow", () => {
  assert.equal(createLaunchHref("curve"), "/create");
  assert.equal(createLaunchHref("flat"), "/create?type=flat");
  assert.equal(createLaunchHref("fair"), "/create?type=fair");
  for (const c of ["curve", "flat", "fair"] as const) {
    const url = new URL(createLaunchHref(c), "https://sol.new");
    assert.equal(resolveCreateLaunchChoice(url.searchParams), c);
  }
});

test("/create page renders Curve by default and honours Flat / Fair deep links", () => {
  const page = src("src/app/create/page.tsx");
  assert.match(page, /resolveCreateLaunchChoice\(await searchParams\)/);
  assert.match(page, /choice === "flat"\) return <FlatCreatePage \/>/);
  assert.match(page, /choice === "fair"\) return <FairLaunchPage \/>/);
  assert.match(page, /return <CurveLaunchPage \/>;\s*}\s*$/);
  assert.match(src("src/app/curve/page.tsx"), /<CurveLaunchPage \/>/);
  assert.match(src("src/app/fair/page.tsx"), /<FairLaunchPage \/>/);
});

test("launch picker is Curve-first with Flat and Fair under a secondary disclosure", () => {
  const picker = src("src/components/launch-type-choice.tsx");
  assert.match(picker, /More launch types \(Flat \/ Fair\)/);
  assert.match(picker, /<details[^>]*open=\{secondaryActive\}/);
  assert.ok(picker.indexOf('data-testid="launch-type-curve"') < picker.indexOf('data-testid="launch-type-more"'));
  assert.ok(picker.indexOf('data-testid="launch-type-more"') < picker.indexOf('data-testid="launch-type-flat"'));
  assert.match(picker, /launch-type-fair/);
  assert.match(src("src/app/create/flat-create.tsx"), /<LaunchTypeChoice active="flat" \/>/);
  assert.match(src("src/app/curve/curve-launch.tsx"), /<LaunchTypeChoice active="curve"( curveFreeActive=\{!funding\.selfFunded\})? \/>/);
  assert.match(src("src/app/fair/fair-launch.tsx"), /<LaunchTypeChoice active="fair" \/>/);
});

test("links that mean Flat still deep-link to the Flat flow", () => {
  assert.match(src("src/app/token/page.tsx"), /href="\/create\?type=flat"/);
  assert.match(src("src/app/fees/page.tsx"), /href: "\/create\?type=flat"/);
});
