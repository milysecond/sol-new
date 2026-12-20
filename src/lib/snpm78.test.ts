import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LAUNCH_TYPES,
  launchPageUrl,
  launchTypeLabel,
  parseLaunchType,
} from "./launch-type";
import { formatTokenLaunchCaption } from "./notify";
import { parseSoundPref, shouldPlayArrival, ARRIVAL_SOUND_COOLDOWN_MS, PRESENCE_SOUND_KEY } from "./presence-sound";
import { validateMintCreationTx, type DecodedIx } from "./create-token/vanity-client-sign";
import { validateTokenPost } from "./token-input";

const MINT = "FA1RbkTpEkYxoC2qdv4FBocFxk9dTRVftCoR91rA3fzY";

test("launch type labels for every launch type", () => {
  assert.equal(launchTypeLabel("fair", "SOL"), "Fair (SOL)");
  assert.equal(launchTypeLabel("fair", "usdc"), "Fair (USDC)");
  assert.equal(launchTypeLabel("fair"), "Fair");
  assert.equal(launchTypeLabel("curve"), "Curve");
  assert.equal(launchTypeLabel("flat"), "Flat");
  assert.equal(launchTypeLabel("pump"), "Pump");
  assert.equal(launchTypeLabel("bags"), "Bags");
  assert.equal(launchTypeLabel("meteora"), "Meteora");
  assert.equal(launchTypeLabel("genesis"), "Genesis");
  assert.equal(launchTypeLabel("float"), "Float");
  assert.equal(launchTypeLabel(null), "Unknown");
  assert.equal(LAUNCH_TYPES.length, 8);
});

test("launch type parsing is allowlisted", () => {
  assert.equal(parseLaunchType("Curve"), "curve");
  assert.equal(parseLaunchType(" fair "), "fair");
  assert.equal(parseLaunchType("<b>x</b>"), null);
  assert.equal(parseLaunchType(42), null);
});

test("telegram caption starts with the launch type and links the right page", () => {
  for (const t of LAUNCH_TYPES) {
    const cap = formatTokenLaunchCaption({ name: "Coin", symbol: "COIN", mintAddress: MINT, network: "mainnet", launchType: t });
    const first = cap.split("\n")[0]!;
    assert.match(first, /<b>Type: /);
    assert.ok(first.includes(launchTypeLabel(t)), t + " label missing: " + first);
    assert.ok(cap.includes(launchPageUrl(t, MINT, "mainnet")), t + " page link");
    assert.ok(cap.includes("LIVE"));
  }
  const fair = formatTokenLaunchCaption({ name: "F", symbol: "F", mintAddress: MINT, network: "mainnet", launchType: "fair", quoteSymbol: "USDC" });
  assert.ok(fair.includes("Type: Fair (USDC)"));
  assert.ok(fair.includes("https://sol.new/fair/" + MINT));
  const fairSol = formatTokenLaunchCaption({ name: "F", symbol: "F", mintAddress: MINT, network: "devnet", launchType: "fair", quoteSymbol: "SOL" });
  assert.ok(fairSol.includes("Type: Fair (SOL)"));
  assert.ok(fairSol.includes("TEST"));
  const gen = formatTokenLaunchCaption({ name: "G", symbol: "G", mintAddress: MINT, launchType: "genesis" });
  assert.ok(gen.includes("https://sol.new/genesis/" + MINT));
});

test("telegram caption escapes HTML and handles missing type", () => {
  const cap = formatTokenLaunchCaption({ name: "<i>x</i>", symbol: "A&B", mintAddress: MINT });
  assert.ok(!cap.includes("<i>"));
  assert.ok(cap.includes("&lt;i&gt;"));
  assert.ok(cap.includes("Type: Unknown"));
});

test("token POST accepts known launch types only", () => {
  const base = { wallet: "7GtJJT6zAo3XP5uFLNWvGXnbMhUHizMTNbaWtavTU3FV", name: "A", symbol: "A" };
  assert.equal(validateTokenPost({ ...base, launchType: "flat" }), null);
  assert.equal(validateTokenPost({ ...base }), null);
  assert.equal(validateTokenPost({ ...base, launchType: "evil" }), "Invalid launchType");
});

test("presence sound defaults ON and persists toggle", () => {
  assert.equal(PRESENCE_SOUND_KEY, "solnew:presence-sound");
  assert.equal(parseSoundPref(null), true);
  assert.equal(parseSoundPref(undefined), true);
  assert.equal(parseSoundPref("on"), true);
  assert.equal(parseSoundPref("off"), false);
  assert.equal(parseSoundPref("0"), false);
});

test("arrival chime cooldown is 20s (cross-tab)", () => {
  assert.equal(ARRIVAL_SOUND_COOLDOWN_MS, 20_000);
  assert.equal(shouldPlayArrival(10_000, -Infinity), true);
  assert.equal(shouldPlayArrival(29_000, 10_000), false);
  assert.equal(shouldPlayArrival(30_000, 10_000), true);
});

const SYS = "11111111111111111111111111111111";
const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const GEN = "GNS1S5J5AspKXgpjz6SvKL66kPaKWAhaGRhCqPRxii2B";
const PAYER = "Payer1111111111111111111111111111111111111";
const OTHER = "Other1111111111111111111111111111111111111";
const u32 = (n: number) => new Uint8Array([n, 0, 0, 0]);
const dbcInit = (): DecodedIx => ({ programId: DBC, keys: [PAYER, MINT], data: Uint8Array.from([0x8c, 0x55, 0xd7, 0xb0, 0x66, 0x36, 0x68, 0x4f]) });

test("vanity sign accepts Meteora / Genesis mint creation and System create of the mint", () => {
  assert.equal(validateMintCreationTx([dbcInit()], [PAYER, MINT], PAYER, MINT).ok, true);
  assert.equal(validateMintCreationTx([{ programId: GEN, keys: [OTHER, MINT, PAYER], data: new Uint8Array([42]) }], [PAYER, MINT], PAYER, MINT).ok, true);
  assert.equal(validateMintCreationTx([{ programId: SYS, keys: [PAYER, MINT], data: u32(0) }], [PAYER, MINT], PAYER, MINT).ok, true);
});

test("vanity sign rejects unrelated or unsafe transactions", () => {
  // plain SOL transfer
  assert.equal(validateMintCreationTx([{ programId: SYS, keys: [PAYER, OTHER], data: u32(2) }], [PAYER, MINT], PAYER, MINT).ok, false);
  // mint is fee payer
  assert.equal(validateMintCreationTx([dbcInit()], [MINT, PAYER], MINT, MINT).ok, false);
  // mint not a signer
  assert.equal(validateMintCreationTx([dbcInit()], [PAYER], PAYER, MINT).ok, false);
  // creates a different mint
  assert.equal(validateMintCreationTx([{ programId: DBC, keys: [PAYER, OTHER], data: dbcInit().data }], [PAYER, MINT], PAYER, MINT).ok, false);
  // System transfer out of the mint
  assert.equal(validateMintCreationTx([dbcInit(), { programId: SYS, keys: [MINT, OTHER], data: u32(2) }], [PAYER, MINT], PAYER, MINT).ok, false);
  // unknown program
  assert.equal(validateMintCreationTx([dbcInit(), { programId: OTHER, keys: [MINT], data: u32(0) }], [PAYER, MINT], PAYER, MINT).ok, false);
  // two creations of the mint
  assert.equal(validateMintCreationTx([dbcInit(), dbcInit()], [PAYER, MINT], PAYER, MINT).ok, false);
  // creates another signer account
  assert.equal(validateMintCreationTx([dbcInit(), { programId: SYS, keys: [PAYER, OTHER], data: u32(0) }], [PAYER, MINT, OTHER], PAYER, MINT).ok, false);
  // Genesis non-initialize instruction
  assert.equal(validateMintCreationTx([{ programId: GEN, keys: [OTHER, MINT], data: new Uint8Array([7]) }], [PAYER, MINT], PAYER, MINT).ok, false);
});
