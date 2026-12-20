import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import nacl from "tweetnacl";
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import {
  buildCreateTokenInstructions,
  buildMetadataJson,
  encodeCreateMetadataV3,
  formatSupply,
  maxSupply,
  normalizeSupply,
  rawSupply,
  validateCreateInput,
} from "./token";
import { createSignedDataItem, deepHash, isIrysGatewayUrl, serializeTags } from "./irys";

const IMG = "https://gateway.irys.xyz/7dswRSuMCgFbUHTxmubyyjUGvprV6DuDTSeaxoBRXrXb";
const base = {
  name: "Sol New",
  symbol: "snew",
  description: "hi",
  imageUrl: IMG,
  supply: "1,000,000,000",
  decimals: 6,
};

test("supply math is exact BigInt", () => {
  assert.equal(normalizeSupply("1,000,000,000"), "1000000000");
  assert.equal(normalizeSupply("0"), null);
  assert.equal(normalizeSupply("1.5"), null);
  assert.equal(normalizeSupply("-3"), null);
  assert.equal(rawSupply("1000000000", 6), BigInt("1000000000000000"));
  assert.equal(rawSupply("1000000000", 9), BigInt("1000000000000000000"));
  assert.equal(rawSupply("18446744073709551615", 0), BigInt("18446744073709551615"));
  assert.equal(rawSupply("18446744073709551616", 0), null);
  assert.equal(rawSupply("18446744074", 9), null);
  assert.equal(maxSupply(9).toString(), "18446744073");
  assert.equal(rawSupply("9007199254740993", 0), BigInt("9007199254740993")); // > 2^53, no float loss
  assert.equal(formatSupply("1000000000"), "1,000,000,000");
});

test("validation defaults: mintable, mutable, freeze revoked", () => {
  const r = validateCreateInput({ ...base });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.value.symbol, "SNEW");
  assert.equal(r.value.revokeMint, false);
  assert.equal(r.value.revokeFreeze, true);
  assert.equal(r.value.lockMetadata, false);
  assert.equal(r.rawAmount, BigInt("1000000000000000"));
});

test("validation rejects bad input", () => {
  assert.equal(validateCreateInput({ ...base, name: "" }).ok, false);
  assert.equal(validateCreateInput({ ...base, name: "x".repeat(33) }).ok, false);
  assert.equal(validateCreateInput({ ...base, symbol: "ABCDEFGHIJK" }).ok, false);
  assert.equal(validateCreateInput({ ...base, symbol: "A B" }).ok, false);
  assert.equal(validateCreateInput({ ...base, decimals: 10 }).ok, false);
  assert.equal(validateCreateInput({ ...base, decimals: 1.5 }).ok, false);
  assert.equal(validateCreateInput({ ...base, website: "javascript:alert(1)" }).ok, false);
  assert.equal(validateCreateInput({ ...base, supply: "99999999999999999999", decimals: 9 }).ok, false);
});

test("socials normalize into metadata JSON", () => {
  const r = validateCreateInput({ ...base, twitter: "@soldotnew", telegram: "t.me/solnew", website: "sol.new", discord: "" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const j = buildMetadataJson(r.value, "image/png") as Record<string, unknown>;
  assert.equal(j.name, "Sol New");
  assert.equal(j.symbol, "SNEW");
  assert.equal(j.image, IMG);
  assert.equal(j.showName, true);
  assert.equal(j.createdOn, "https://sol.new");
  assert.equal(j.twitter, "https://x.com/soldotnew");
  assert.deepEqual(j.extensions, {
    website: "https://sol.new/",
    twitter: "https://x.com/soldotnew",
    telegram: "https://t.me/solnew",
  });
  assert.equal("discord" in j, false);
});

test("CreateMetadataAccountV3 encoding", () => {
  const d = encodeCreateMetadataV3({ name: "A", symbol: "B", uri: "C", isMutable: true });
  assert.deepEqual([...d], [33, 1, 0, 0, 0, 65, 1, 0, 0, 0, 66, 1, 0, 0, 0, 67, 0, 0, 0, 0, 0, 1, 0]);
});

test("tx builder: authorities and optional revoke", () => {
  const payer = Keypair.generate().publicKey;
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const r = validateCreateInput({ ...base });
  assert.ok(r.ok);
  if (!r.ok) return;
  const ixs = buildCreateTokenInstructions({ payer, owner, mint, input: r.value, rawAmount: r.rawAmount, metadataUri: IMG, mintRentLamports: 1461600 });
  assert.equal(ixs.length, 7);
  // initializeMint2: [20, decimals, mintAuth(32), option(1), freeze(32)]
  const init = ixs[3]!.data;
  assert.equal(init[0], 20);
  assert.equal(init[1], 6);
  assert.equal(new PublicKey(init.subarray(2, 34)).toBase58(), owner.toBase58());
  assert.equal(init[34], 0); // freeze authority: None
  const mintTo = ixs[6]!.data;
  assert.equal(mintTo.readBigUInt64LE(1), BigInt("1000000000000000"));

  const r2 = validateCreateInput({ ...base, revokeMint: true, revokeFreeze: false, lockMetadata: true });
  assert.ok(r2.ok);
  if (!r2.ok) return;
  const ixs2 = buildCreateTokenInstructions({ payer, owner, mint, input: r2.value, rawAmount: r2.rawAmount, metadataUri: IMG, mintRentLamports: 1461600 });
  assert.equal(ixs2.length, 8);
  assert.equal(ixs2[3]!.data[34], 1); // freeze authority kept
  assert.equal(ixs2[4]!.data[ixs2[4]!.data.length - 2], 0); // isMutable false
  assert.equal(ixs2[7]!.data[0], 6); // SetAuthority
});

test("irys: tags + deepHash + signed item verifies", async () => {
  assert.deepEqual([...serializeTags([{ name: "a", value: "b" }])], [2, 2, 97, 2, 98, 0]);
  assert.equal((await deepHash(new Uint8Array(0))).length, 48);
  const kp = nacl.sign.keyPair();
  const item = await createSignedDataItem(new TextEncoder().encode("{}"), [{ name: "Content-Type", value: "application/json" }], kp.secretKey, new Uint8Array(32));
  const view = new DataView(item.bytes.buffer, item.bytes.byteOffset);
  assert.equal(view.getUint16(0, true), 2);
  const sig = item.bytes.slice(2, 66);
  assert.deepEqual(item.bytes.slice(66, 98), kp.publicKey);
  const enc = new TextEncoder();
  const msg = await deepHash([enc.encode("dataitem"), enc.encode("1"), enc.encode("2"), kp.publicKey, new Uint8Array(0), new Uint8Array(32), serializeTags([{ name: "Content-Type", value: "application/json" }]), enc.encode("{}")]);
  assert.ok(nacl.sign.detached.verify(msg, sig, kp.publicKey));
  assert.ok(isIrysGatewayUrl(IMG));
  assert.equal(isIrysGatewayUrl("https://evil.xyz/abc"), false);
  assert.equal(isIrysGatewayUrl(`${IMG}/../x`), false);
});

test("mainnet simulation (CREATE_SIM=1)", { skip: process.env.CREATE_SIM !== "1" }, async () => {
  const conn = new Connection(process.env.SIM_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
  const payer = new PublicKey(process.env.SIM_PAYER || "35SEA3BKkK6478u9ZhBDqSZCzhK1VBFY3QV2Rp6HqTf6");
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  for (const flags of [{}, { revokeMint: true, revokeFreeze: false, lockMetadata: true }]) {
    const r = validateCreateInput({ ...base, ...flags });
    assert.ok(r.ok);
    if (!r.ok) return;
    const ixs = buildCreateTokenInstructions({ payer, owner, mint, input: r.value, rawAmount: r.rawAmount, metadataUri: IMG, mintRentLamports: await conn.getMinimumBalanceForRentExemption(82) });
    const { blockhash } = await conn.getLatestBlockhash();
    const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage();
    const vtx = new VersionedTransaction(msg);
    const pre = await conn.getBalance(payer);
    const sim = await conn.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [payer.toBase58()] } });
    if (sim.value.err) console.log(sim.value.logs);
    assert.equal(sim.value.err, null);
    const post = sim.value.accounts![0]!.lamports;
    console.log(`  flags=${JSON.stringify(flags)} payer cost=${(pre - post) / 1e9} SOL, CU=${sim.value.unitsConsumed}, txBytes=${vtx.serialize().length}`);
  }
});

test("vanity: removed styles (rks, claw, molt, geig, kora) are hidden and rejected", async () => {
  const { VANITY_POOLS, REMOVED_VANITY_STYLES, isRemovedVanityStyle, reserveCategoryVanity, VanityUnavailableError } = await import("./vanity");
  assert.deepEqual([...REMOVED_VANITY_STYLES].sort(), ["claw", "geig", "kora", "molt", "rks"]);
  for (const id of ["rks", "RKS", "CLAW", "claw", "Claw", "MOLT", "molt", "geig", "GEIG", "kora", " kora "]) {
    assert.equal(isRemovedVanityStyle(id), true, id);
  }
  for (const id of ["NEW", "XXXX", "HIT", "meme", "ore", "gieg"]) assert.equal(isRemovedVanityStyle(id), false, id);
  // Every removed style exists as a pool (so the removal actually hides something) and the rest stay offered.
  const ids = VANITY_POOLS.map((p) => p.id);
  for (const r of REMOVED_VANITY_STYLES) assert.ok(ids.some((id) => id.toLowerCase() === r), r);
  assert.deepEqual(ids.filter((id) => !isRemovedVanityStyle(id)).length, ids.length - 5);
  // Claim path rejects removed styles before touching the DB.
  for (const id of ["rks", "CLAW", "claw", "MOLT", "geig", "kora"]) {
    await assert.rejects(() => reserveCategoryVanity(id, "test-res", async () => false), VanityUnavailableError, id);
  }
});

test("vanity: reservation lifecycle in sqlite (node:sqlite)", async (t) => {
  let DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): { all(...a: unknown[]): Record<string, unknown>[]; run(...a: unknown[]): unknown } };
  try {
    ({ DatabaseSync } = (await import("node:sqlite" as string)));
  } catch {
    t.skip("node:sqlite unavailable");
    return;
  }
  const d = new DatabaseSync(":memory:");
  d.exec(`CREATE TABLE ground_keys (id INTEGER PRIMARY KEY AUTOINCREMENT, public_key TEXT UNIQUE NOT NULL, secret_key TEXT NOT NULL, prefix TEXT NOT NULL, consumed INTEGER DEFAULT 0, consumed_by TEXT, reserved_at INTEGER);
    CREATE TABLE create_mints (id TEXT PRIMARY KEY, wallet TEXT NOT NULL, ip_hash TEXT NOT NULL, mint TEXT, signature TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
    INSERT INTO ground_keys (public_key, secret_key, prefix) VALUES ('NEWaaa', 's', 'NEW'), ('NEWbbb', 's', 'NEW'), ('NEWccc', 's', 'NEW');`);
  const now = Math.floor(Date.now() / 1000);
  // atomic reserve: second claim of same key gets nothing
  const claim = (pk: string, rid: string) =>
    d.prepare(`UPDATE ground_keys SET consumed = 1, consumed_by = ?, reserved_at = ? WHERE public_key = ? AND consumed = 0 RETURNING public_key`).all(`create:${rid}`, now, pk);
  assert.equal(claim("NEWaaa", "r1").length, 1);
  assert.equal(claim("NEWaaa", "r2").length, 0);
  assert.equal(claim("NEWbbb", "r3").length, 1);
  // launch flows' claim can't take reserved keys
  const launch = d.prepare(`UPDATE ground_keys SET consumed = 1, consumed_by = 'pending' WHERE id = (SELECT id FROM ground_keys WHERE prefix = ? AND consumed = 0 LIMIT 1) RETURNING public_key`).all("NEW");
  assert.equal(launch[0]!.public_key, "NEWccc");
  d.exec(`INSERT INTO create_mints VALUES ('r1', 'WalletA', 'ip', 'NEWaaa', 'sig', 'landed', ${now - 400}), ('r3', 'WalletB', 'ip', 'NEWbbb', 'sig', 'expired', ${now - 400});`);
  const R = "create:";
  d.prepare(`UPDATE ground_keys SET consumed_by = ? || COALESCE((SELECT wallet FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?)), 'unknown'), reserved_at = NULL
      WHERE consumed = 1 AND consumed_by LIKE ? AND EXISTS (SELECT 1 FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?) AND m.status = 'landed')`).run("create-used:", R.length + 1, `${R}%`, R.length + 1);
  d.prepare(`UPDATE ground_keys SET consumed = 0, consumed_by = NULL, reserved_at = NULL WHERE consumed = 1 AND consumed_by LIKE ?
      AND (EXISTS (SELECT 1 FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?) AND m.status IN ('expired', 'failed'))
        OR ((reserved_at IS NULL OR reserved_at <= ?) AND NOT EXISTS (SELECT 1 FROM create_mints m WHERE m.id = substr(ground_keys.consumed_by, ?) AND m.status IN ('pending', 'landed'))))`).run(`${R}%`, R.length + 1, now - 180, R.length + 1);
  const rows = d.prepare("SELECT public_key, consumed, consumed_by FROM ground_keys ORDER BY id").all();
  assert.deepEqual(rows.map((r: Record<string, unknown>) => [r.public_key, r.consumed, r.consumed_by]), [
    ["NEWaaa", 1, "create-used:WalletA"],
    ["NEWbbb", 0, null],
    ["NEWccc", 1, "pending"],
  ]);
});

test("vanity: list counts are batched into one UNION ALL query per database", async () => {
  const { vanityCountSql, VANITY_POOLS, isRemovedVanityStyle } = await import("./vanity");
  const { DatabaseSync } = await import("node:sqlite" as string).catch(() => ({ DatabaseSync: null as unknown as never }));
  for (const which of ["solnew", "addresses"] as const) {
    const sql = vanityCountSql(which);
    const pools = VANITY_POOLS.filter((p) => p.db === which && !isRemovedVanityStyle(p.id));
    assert.equal((sql.match(/SELECT/g) ?? []).length, pools.length, which);
    assert.equal((sql.match(/UNION ALL/g) ?? []).length, Math.max(0, pools.length - 1), which);
    for (const r of VANITY_POOLS.filter((p) => isRemovedVanityStyle(p.id) && p.db === which)) {
      assert.ok(!sql.includes(`'${r.id}' AS pool`), r.id);
    }
  }
  if (DatabaseSync) {
    // Execute the batched addresses query against in-memory tables and compare with per-pool counts.
    const d = new DatabaseSync(":memory:");
    const pools = VANITY_POOLS.filter((p) => p.db === "addresses");
    for (const p of pools) {
      d.exec(`CREATE TABLE IF NOT EXISTS ${p.table} (id INTEGER PRIMARY KEY AUTOINCREMENT, ${p.keyCol} TEXT, prefix TEXT, consumed INTEGER DEFAULT 0);`);
    }
    d.exec(`INSERT INTO new_keypairs (public_key) VALUES ('aaaNew1'), ('bbbNew2'), ('cccPump');`);
    d.exec(`INSERT INTO keypairs (address, prefix) VALUES ('xxxxA', 'xxxx'), ('xxxxB', 'xxxx'), ('clawC', 'claw');`);
    const rows = d.prepare(vanityCountSql("addresses")).all() as { pool: string; n: number }[];
    const m = new Map(rows.map((r) => [r.pool, Number(r.n)]));
    assert.equal(m.get("new"), 2); // 'cccPump' blocked by suffix
    assert.equal(m.get("XXXX"), 2);
  }
});

test("vanity: listing is read-only and cleanup is throttled in the background", async () => {
  const src = await import("node:fs").then((fs) => fs.readFileSync(path.join(process.cwd(), "src/lib/create-token/vanity.ts"), "utf8")).catch(() => "");
  const route = await import("node:fs").then((fs) => fs.readFileSync(path.join(process.cwd(), "src/app/api/create/vanity/route.ts"), "utf8")).catch(() => "");
  if (src) {
    const body = src.slice(src.indexOf("export async function listCategories"), src.indexOf("/**\n * Claim the next available key"));
    assert.ok(!body.includes("reconcileVanity()"), "listCategories must not reconcile inline");
    assert.ok(!body.includes("reconcileClaims()"), "listCategories must not reconcile claims inline");
  }
  if (route) {
    assert.ok(route.includes("s-maxage=15, stale-while-revalidate=60"));
    assert.ok(!route.includes("no-store"));
    assert.ok(route.includes("scheduleVanityReconcile"));
  }
});
