/**
 * Launch-abuse guard unit tests (offline):
 *  - cf-ipcountry: ID -> self-funded only (no free sponsorship)
 *  - AU / US / missing header -> normal free sponsorship
 *  - all 17 banned spam-ring wallets detected; others not
 *  - Curve/Flat build + status routes and Fair launch wire the guard in
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BANNED_LAUNCH_WALLETS,
  BANNED_WALLET_ERROR,
  SELF_FUNDED_ONLY_COUNTRIES,
  anyWalletBannedFromLaunch,
  getRequestCountry,
  isCountrySelfFundedOnly,
  isWalletBannedFromLaunch,
  selfFundedOnlyCountries,
} from "./launch-abuse";
import { selfFundedBannerCopy } from "./self-funded-launch";

const req = (country?: string) =>
  new Request("https://sol.new/api/curve/status", country === undefined ? {} : { headers: { "cf-ipcountry": country } });

const BANNED = [
  "3hcFKXa2WaBASrEs47JDjqiZNpxGuEFRCK6LQbssTpCQ",
  "6NsexEgb7CQsUDfUv1NVyohN2znCsPU3VdAPoAJJ2vMu",
  "FJWbcKkyRbvRxasosXHdjpNePhPyVcj7JerDjzRG7gjN",
  "CLTSAbCmxMtsaW4HyFVKLaLYy5Rr83NNnbUdSF7Yu1Xq",
  "F4RQKM8fioHj9PKo8Yz33f44iteS7suS7tv34A7vtbEh",
  "Cx6Dwnx9saMn4Xj6Xv4Wxu2HFv6WHs3nHUGi6WmSBpWR",
  "Atj2bfMqqFfjie3H66cBGi4cVxeMtpaeQJvJ2C444CQW",
  "8DDM7mmLo9yEpHA6c9kQaRrfUgWRcri18CYBoC9MQjKL",
  "7smH3dNZ51ntPcZJkNn9Z7mUBwXkkCRgpvgvRvoJBnF4",
  "2NAEVKoETvX8CQdWP5S3KVnamXKGL8BMDuHp2SwHkxqV",
  "fns2VpvcMsQRspGR2dyztQa8sx7uuPBeP57GeHjBmc1",
  "DYXtywPoDi5aU91GGbAhiEEuH7FPDfvKnrFKDRwdwzbB",
  "BtmHb95owM343znHCDUBrHCGqYHGFc7JMX7xrKLG3Ncu",
  "BqssUtYk9jZFmbKyoi2sL3DvtVx4bHVQC9qJ7g1tmaRx",
  "BjT8aBwxPpzRveQKCfxTfmXCZs9ftyNZ822EU5kY5jz9",
  "3Lponf635JBWEJhbva8GWUAauHcX1SXXztj6JjbzrrSr",
  "38UBEpyLek49dG3D5PMihK2AzEtkQpNr3pM9bnoZYnjt",
];

test("cf-ipcountry ID triggers self-funded-only", () => {
  assert.ok(SELF_FUNDED_ONLY_COUNTRIES.has("ID"));
  assert.equal(getRequestCountry(req("ID")), "ID");
  assert.equal(isCountrySelfFundedOnly(req("ID")), true);
  assert.equal(isCountrySelfFundedOnly(req(" id ")), true);
  assert.equal(isCountrySelfFundedOnly(req("Id")), true);
});

test("AU / US / missing / unknown country keep normal free sponsorship", () => {
  for (const c of ["AU", "US", "SG", "XX", "T1"]) assert.equal(isCountrySelfFundedOnly(req(c)), false, c);
  assert.equal(getRequestCountry(req()), null);
  assert.equal(isCountrySelfFundedOnly(req()), false);
  assert.equal(isCountrySelfFundedOnly(req("")), false);
});

test("optional env extension adds countries but never removes ID", () => {
  assert.deepEqual([...selfFundedOnlyCountries("")].sort(), ["ID"]);
  assert.deepEqual([...selfFundedOnlyCountries("xx, yy")].sort(), ["ID", "XX", "YY"]);
  assert.equal(isCountrySelfFundedOnly(req("XX"), "XX"), true);
  assert.equal(isCountrySelfFundedOnly(req("ID"), "XX"), true);
});

test("all 17 banned wallets are banned; others are not", () => {
  assert.equal(BANNED.length, 17);
  assert.equal(BANNED_LAUNCH_WALLETS.size, 17);
  for (const w of BANNED) {
    assert.equal(isWalletBannedFromLaunch(w), true, w);
    assert.equal(BANNED_LAUNCH_WALLETS.has(w), true, w);
  }
  assert.equal(isWalletBannedFromLaunch("  " + BANNED[0] + " "), true);
  for (const w of [
    "Deqi6CBfo2FR2XVZXxSwmcjELy1JdbAXWDNFPzDAbtxW",
    "2qmhbKEPMLXf3FCNYVYedh22NKSzgWNigkM3nvz9AK9P",
    BANNED[0].toLowerCase(),
    "",
    null,
    undefined,
  ]) {
    assert.equal(isWalletBannedFromLaunch(w), false, String(w));
  }
  assert.equal(anyWalletBannedFromLaunch("not-banned", undefined, BANNED[3]), true);
  assert.equal(anyWalletBannedFromLaunch("not-banned", 42, null), false);
  assert.equal(BANNED_WALLET_ERROR, "This wallet is restricted from launching tokens on sol.new.");
});

test("region banner explains self-funded launch", () => {
  assert.match(selfFundedBannerCopy("curve", undefined, "region"), /aren't available in your region.*~0\.016 SOL/);
  assert.match(selfFundedBannerCopy("flat", undefined, "region"), /aren't available in your region/);
});

test("routes wire the guard", () => {
  const root = process.cwd();
  const read = (p: string) => readFileSync(path.join(root, p), "utf8");
  for (const p of ["src/app/api/curve/build/route.ts", "src/app/api/create/build/route.ts"]) {
    const s = read(p);
    assert.match(s, /anyWalletBannedFromLaunch\(owner\.toBase58\(\)/, p);
    assert.match(s, /status: 403/, p);
    assert.match(s, /const regionSelfFundedOnly = isCountrySelfFundedOnly\(req\)/, p);
    if (p.includes("/curve/")) {
      assert.match(s, /let selfFunded = regionSelfFundedOnly \|\| decideSelfFunded/, p);
      assert.match(s, /const selfFunded = regionSelfFundedOnly \|\| lowBalance \|\| dailyReached/, p);
    } else {
      // Flat is never sponsored: always self-funded.
      assert.match(s, /const selfFunded = true;/, p);
      assert.doesNotMatch(s, /decideSelfFunded\(/, p);
      assert.match(s, /sponsored: false,\s*selfFundedOnly: true,\s*freeAvailable: false,/, p);
    }
    assert.match(s, /regionSelfFundedOnly,/, p);
  }
  assert.match(read("src/app/api/curve/status/route.ts"), /export \{ GET \} from "\.\.\/build\/route"/);
  assert.match(read("src/app/api/create/status/route.ts"), /export \{ GET \} from "\.\.\/build\/route"/);
  assert.match(read("src/app/api/fair/launch/route.ts"), /isWalletBannedFromLaunch\(creatorPk\.toBase58\(\)\)/);
});
