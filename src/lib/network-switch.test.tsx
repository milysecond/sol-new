/** Test | Live network switch + Test-mode banner tests. Run: npm run test:network-switch */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NetworkProvider } from "@/lib/network";
import { NetworkSwitch, TestModeBanner } from "@/components/network-switch";

const root = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

const sw = renderToStaticMarkup(
  <NetworkProvider>
    <NetworkSwitch />
  </NetworkProvider>,
);
// SSR starts on mainnet (Live) — localStorage is read after mount.
const bannerLive = renderToStaticMarkup(
  <NetworkProvider>
    <TestModeBanner />
  </NetworkProvider>,
);

test("header switch shows both Test and Live options", () => {
  assert.match(sw, /role="group"/);
  assert.match(sw, /aria-label="Network: Test or Live"/);
  const buttons = sw.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.equal(buttons.length, 2);
  assert.match(buttons[0] ?? "", />Test<\/button>/);
  assert.match(buttons[1] ?? "", />Live<\/button>/);
});

test("switch exposes pressed state; Live is active by default", () => {
  const buttons = sw.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.match(buttons[0] ?? "", /aria-pressed="false"/);
  assert.match(buttons[1] ?? "", /aria-pressed="true"/);
  assert.match(buttons[1] ?? "", /bg-emerald-500/);
  assert.match(sw, /data-network-switch="mainnet"/);
});

test("switch buttons select a network directly and use amber for Test", () => {
  const src = read("src/components/network-switch.tsx");
  assert.match(src, /onClick=\{\(\) => setNetwork\(target\)\}/);
  assert.match(src, /"devnet",\s*"Test"/);
  assert.match(src, /"mainnet",\s*"Live"/);
  assert.match(src, /bg-amber-400 text-amber-950/);
  assert.match(src, /hover:bg-amber-500\/15/);
  assert.match(src, /hover:bg-emerald-500\/15/);
});

test("Test-mode banner is hidden on Live", () => {
  assert.equal(bannerLive, "");
});

test("Test-mode banner explains Devnet play money and has Switch to Live", () => {
  const src = read("src/components/network-switch.tsx");
  const banner = src.slice(src.indexOf("export function TestModeBanner"));
  assert.match(banner, /if \(network !== "devnet"\) return null;/);
  assert.match(banner, /Test mode/);
  assert.match(banner, /Solana Devnet — play money/);
  assert.match(banner, /onClick=\{\(\) => setNetwork\("mainnet"\)\}/);
  assert.match(banner, /Switch to Live/);
  assert.match(banner, /bg-emerald-600/);
  assert.match(banner, /role="status"/);
});

test("network context exposes setNetwork that persists and skips no-op switches", () => {
  const src = read("src/lib/network.tsx");
  assert.match(src, /setNetwork: \(next: Network\) => void;/);
  assert.match(src, /if \(next === network\) return;/);
  assert.match(src, /localStorage\.setItem\("sol\.new\.network", next\)/);
  assert.match(src, /setNetwork: switchNetwork/);
});

test("navbar uses the segmented switch and renders the Test-mode banner under the header", () => {
  const nav = read("src/components/navbar.tsx");
  assert.match(nav, /<NetworkSwitch \/>/);
  assert.match(nav, /<TestModeBanner \/>/);
  assert.doesNotMatch(nav, /network === "devnet" \? "test" : "live"/);
  const header = nav.indexOf('sticky top-0 z-[80] border-b');
  const banner = nav.indexOf("<TestModeBanner />");
  const bottomNav = nav.indexOf("{/* Phone bottom nav */}");
  assert.ok(header > 0 && banner > header && banner < bottomNav);
  // sticky wrapper keeps banner visible while scrolling
  assert.match(nav, /<nav className="sticky top-0 z-\[80\]">/);
});

test("no duplicate single-pill network toggle remains on What's new", () => {
  const wn = read("src/app/whats-new/page.tsx");
  assert.doesNotMatch(wn, /onClick=\{toggle\}/);
});

test("mobile header cannot collapse the left cluster (no Test | Live overlap with visitor badge)", () => {
  const nav = read("src/components/navbar.tsx");
  // The left cluster must not shrink below its content, otherwise the switch spills over its neighbour.
  assert.match(nav, /<div className="flex items-center gap-1 sm:gap-1\.5 shrink-0">/);
  assert.doesNotMatch(nav, /<div className="flex items-center gap-1 sm:gap-1\.5 min-w-0">/);
  // Switch itself stays shrink-0.
  assert.match(read("src/components/network-switch.tsx"), /inline-flex shrink-0 items-center/);
});

test("visitor badge is hidden on phones/tablets (< md) so the header row fits", () => {
  const nav = read("src/components/navbar.tsx");
  assert.match(nav, /<div className="hidden md:block" data-presence-slot="header">\s*<LivePresence \/>/);
});

test("header wallet pill is compact on phones: balance + SOL only, USD and address from sm up", () => {
  const nav = read("src/components/navbar.tsx");
  assert.match(nav, /data-header-wallet=""/);
  assert.match(nav, /<SolUsd sol=\{balance\} className="hidden sm:inline text-\[10px\] sm:text-xs" \/>/);
  assert.match(nav, /<span className="hidden sm:inline text-gray-700 dark:text-white\/60 max-w-\[90px\] truncate font-mono">/);
});

test("Test-mode bar uses a slim Switch to Live pill and a hairline bottom border", () => {
  const banner = read("src/components/network-switch.tsx");
  assert.match(banner, /border-b border-amber-500\/25/);
  assert.match(banner, /bg-emerald-600 [^"]*h-7 /);
});
