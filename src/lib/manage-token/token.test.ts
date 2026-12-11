import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { buildCreateTokenInstructions, metadataPda, validateCreateInput } from "../create-token/token";
import {
  MANAGE_ACTIONS,
  U64_MAX,
  buildMintMoreInstructions,
  buildRevokeInstructions,
  buildUpdateMetadataInstructions,
  canDo,
  capabilitiesFor,
  decodeMetadata,
  denyReason,
  encodeUpdateMetadataV2,
  buildBurnInstructions,
  emptyBalance,
  formatRawAmount,
  percentOfRaw,
  validateBurn,
  type HolderBalance,
  mintHeadroom,
  nextDataV2,
  parseAddress,
  parseUiAmount,
  tokenProgramFor,
  updateMetadataInstruction,
  validateNameSymbol,
  type MetadataAccount,
} from "./token";

const IMG = "https://gateway.irys.xyz/7nE4dNeTk6D3PbqjaXQtTgnqCJ4Tm2Hca4dK8e8X3KQe";

test("UpdateMetadataAccountV2: lock only", () => {
  // [15, data:None, newUA:None, primarySale:None, isMutable:Some(false)]
  assert.deepEqual([...encodeUpdateMetadataV2({ data: null, isMutable: false })], [15, 0, 0, 0, 1, 0]);
  assert.deepEqual([...encodeUpdateMetadataV2({ data: null })], [15, 0, 0, 0, 0]);
});

test("UpdateMetadataAccountV2: data with no creators/collection/uses", () => {
  const d = encodeUpdateMetadataV2({
    data: { name: "A", symbol: "B", uri: "C", sellerFeeBasisPoints: 500, creators: null, collection: null, uses: null },
  });
  assert.deepEqual([...d], [15, 1, 1, 0, 0, 0, 65, 1, 0, 0, 0, 66, 1, 0, 0, 0, 67, 0xf4, 0x01, 0, 0, 0, 0, 0, 0]);
});

test("UpdateMetadataAccountV2: creators, collection, uses, new UA, primary sale", () => {
  const c = Keypair.generate().publicKey;
  const ua = Keypair.generate().publicKey;
  const d = encodeUpdateMetadataV2({
    data: {
      name: "",
      symbol: "",
      uri: "",
      sellerFeeBasisPoints: 0,
      creators: [{ address: c.toBase58(), verified: true, share: 100 }],
      collection: { verified: false, key: c.toBase58() },
      uses: { useMethod: 2, remaining: BigInt(3), total: BigInt(4) },
    },
    newUpdateAuthority: ua.toBase58(),
    primarySaleHappened: true,
    isMutable: true,
  });
  let o = 1 + 1 + 12 + 2; // disc, Some(data), 3 empty strings, fee
  assert.equal(d[o], 1); // creators Some
  assert.equal(new DataView(d.buffer).getUint32(o + 1, true), 1);
  assert.deepEqual(d.slice(o + 5, o + 37), c.toBytes());
  assert.equal(d[o + 37], 1); // verified
  assert.equal(d[o + 38], 100); // share
  o += 39;
  assert.deepEqual([d[o], d[o + 1]], [1, 0]); // collection Some, unverified
  o += 34;
  assert.deepEqual([d[o], d[o + 1]], [1, 2]); // uses Some, method 2
  o += 18;
  assert.equal(d[o], 1);
  assert.deepEqual(d.slice(o + 1, o + 33), ua.toBytes());
  o += 33;
  assert.deepEqual([...d.slice(o)], [1, 1, 1, 1]);
});

/** Build a MetadataV1 account buffer the way Token Metadata lays it out (padded strings). */
function fakeMetadata(ua: PublicKey, mint: PublicKey, isMutable: boolean, withTail = true): Uint8Array {
  const enc = new TextEncoder();
  const str = (s: string, pad: number) => {
    const b = new Uint8Array(4 + pad);
    new DataView(b.buffer).setUint32(0, pad, true);
    b.set(enc.encode(s), 4);
    return [...b];
  };
  const bytes = [
    4,
    ...ua.toBytes(),
    ...mint.toBytes(),
    ...str("Sol New", 32),
    ...str("SNEW", 10),
    ...str(IMG, 200),
    0x10,
    0x27, // 10000 bps
    1,
    1,
    0,
    0,
    0,
    ...ua.toBytes(),
    1,
    100, // one verified creator
    0, // primary sale
    isMutable ? 1 : 0,
  ];
  if (withTail) bytes.push(1, 255, 1, 2, 0, 0, 0); // edition_nonce, token_standard=Fungible, no collection, no uses, ...
  return Uint8Array.from(bytes);
}

test("decodeMetadata strips padding and keeps creators", () => {
  const ua = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const m = decodeMetadata(fakeMetadata(ua, mint, true));
  assert.equal(m.updateAuthority, ua.toBase58());
  assert.equal(m.mint, mint.toBase58());
  assert.equal(m.name, "Sol New");
  assert.equal(m.symbol, "SNEW");
  assert.equal(m.uri, IMG);
  assert.equal(m.sellerFeeBasisPoints, 10000);
  assert.deepEqual(m.creators, [{ address: ua.toBase58(), verified: true, share: 100 }]);
  assert.equal(m.isMutable, true);
  assert.equal(m.collection, null);
  assert.equal(decodeMetadata(fakeMetadata(ua, mint, false, false)).isMutable, false);
  assert.throws(() => decodeMetadata(Uint8Array.from([1, 2, 3])));
});

test("nextDataV2 preserves royalties/creators; edit encodes them back", () => {
  const ua = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const m = decodeMetadata(fakeMetadata(ua, mint, true));
  const d = nextDataV2(m, "New", "NEW", IMG);
  assert.equal(d.sellerFeeBasisPoints, 10000);
  assert.deepEqual(d.creators, m.creators);
  assert.throws(() => nextDataV2(m, "a", "b", `https://x.y/${"a".repeat(250)}`));
  const [, , ix] = buildUpdateMetadataInstructions({ metadata: metadataPda(mint), authority: ua, data: d, lock: false });
  assert.equal(ix!.data[0], 15);
  assert.equal(ix!.data[ix!.data.length - 1], 0); // isMutable: None (unchanged)
  assert.ok(ix!.keys[1]!.isSigner && ix!.keys[1]!.pubkey.equals(ua));
  const [, , lockIx] = buildUpdateMetadataInstructions({ metadata: metadataPda(mint), authority: ua, data: null, lock: true });
  assert.deepEqual([...lockIx!.data], [15, 0, 0, 0, 1, 0]);
});

test("mint-more amount math (exact BigInt, u64 overflow)", () => {
  assert.equal(parseUiAmount("1", 6), BigInt(1_000_000));
  assert.equal(parseUiAmount("1,000.5", 6), BigInt(1_000_500_000));
  assert.equal(parseUiAmount(".000001", 6), BigInt(1));
  assert.equal(parseUiAmount("1.0000000", 6), BigInt(1_000_000)); // trailing zeros ok
  assert.equal(parseUiAmount("0.0000001", 6), null); // too precise
  assert.equal(parseUiAmount("0", 6), null);
  assert.equal(parseUiAmount("", 6), null);
  assert.equal(parseUiAmount("-1", 6), null);
  assert.equal(parseUiAmount("1e9", 6), null);
  assert.equal(parseUiAmount("1.5", 0), null);
  assert.equal(parseUiAmount("18446744073709551615", 0), U64_MAX);
  assert.equal(parseUiAmount("18446744073709551616", 0), null);
  assert.equal(parseUiAmount("18446744073710", 6), null); // > u64 once scaled
  assert.equal(parseUiAmount("18446744073709.551615", 6), U64_MAX);
  // 9_007_199_254_740_993 is not representable as a JS number
  assert.equal(parseUiAmount("9007199254740993", 0), BigInt("9007199254740993"));
  assert.equal(formatRawAmount(BigInt("1000000000000000"), 6), "1,000,000,000");
  assert.equal(formatRawAmount("1500000", 6), "1.5");
  assert.equal(formatRawAmount("42", 0), "42");
  assert.equal(mintHeadroom(U64_MAX), BigInt(0));
  assert.equal(mintHeadroom(U64_MAX - BigInt(5)), BigInt(5));
});

test("authority checks", () => {
  const me = Keypair.generate().publicKey.toBase58();
  const other = Keypair.generate().publicKey.toBase58();
  const s = { mintAuthority: me, freezeAuthority: null, metadata: { updateAuthority: me, isMutable: true } };
  assert.deepEqual(capabilitiesFor(s, me), { updateMetadata: true, mint: true, revokeMint: true, revokeFreeze: false, lock: true });
  const none = capabilitiesFor(s, other);
  assert.ok(Object.values(none).every((v) => !v));
  assert.ok(Object.values(capabilitiesFor(s, null)).every((v) => !v));
  const locked = capabilitiesFor({ ...s, metadata: { updateAuthority: me, isMutable: false } }, me);
  assert.equal(locked.updateMetadata, false);
  assert.equal(locked.lock, false);
  assert.equal(canDo(locked, "mint"), true);
  assert.equal(canDo(locked, "update"), false);
  assert.match(denyReason({ ...s, metadata: { updateAuthority: me, isMutable: false } }, "update"), /locked/);
  assert.match(denyReason({ ...s, mintAuthority: null }, "mint"), /already disabled/);
  assert.match(denyReason(s, "revokeFreeze"), /already revoked/);
  assert.match(denyReason({ ...s, metadata: null }, "lock"), /no Metaplex/);
});

test("input validation", () => {
  assert.deepEqual(validateNameSymbol(" Sol ", "snew"), { ok: true, name: "Sol", symbol: "SNEW" });
  assert.equal(validateNameSymbol("", "X").ok, false);
  assert.equal(validateNameSymbol("x".repeat(33), "X").ok, false);
  assert.equal(validateNameSymbol("ok", "ELEVENCHARS").ok, false);
  assert.equal(validateNameSymbol("ok", "A B").ok, false);
  assert.equal(validateNameSymbol("bad\u0000", "X").ok, false);
  assert.equal(parseAddress("not-a-key"), null);
  const pda = metadataPda(Keypair.generate().publicKey);
  assert.ok(parseAddress(pda.toBase58()));
  assert.equal(parseAddress(pda.toBase58(), true), null); // PDAs aren't wallets
  assert.equal(tokenProgramFor(TOKEN_PROGRAM_ID.toBase58()), TOKEN_PROGRAM_ID);
  assert.equal(tokenProgramFor(TOKEN_2022_PROGRAM_ID.toBase58()), TOKEN_2022_PROGRAM_ID);
  assert.equal(tokenProgramFor(Keypair.generate().publicKey.toBase58()), null);
});

test("builders: mint-more and revoke", () => {
  const payer = Keypair.generate().publicKey;
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const ixs = buildMintMoreInstructions({ payer, authority: owner, mint, recipient: owner, rawAmount: BigInt("12345678901234567"), programId: TOKEN_PROGRAM_ID });
  assert.equal(ixs.length, 4);
  assert.deepEqual([...ixs[2]!.data], [1]); // ATA CreateIdempotent
  assert.ok(ixs[2]!.keys[0]!.pubkey.equals(payer));
  assert.equal(ixs[3]!.data[0], 7); // MintTo
  assert.equal(Buffer.from(ixs[3]!.data).readBigUInt64LE(1), BigInt("12345678901234567"));
  const [, , rm] = buildRevokeInstructions({ authority: owner, mint, kind: "mint", programId: TOKEN_PROGRAM_ID });
  assert.deepEqual([...rm!.data], [6, 0, 0]); // SetAuthority MintTokens -> None
  const [, , rf] = buildRevokeInstructions({ authority: owner, mint, kind: "freeze", programId: TOKEN_PROGRAM_ID });
  assert.deepEqual([...rf!.data], [6, 1, 0]); // FreezeAccount -> None
});

test("mainnet simulation (MANAGE_SIM=1)", { skip: process.env.MANAGE_SIM !== "1" }, async () => {
  const conn = new Connection(process.env.SIM_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
  const payer = new PublicKey(process.env.SIM_PAYER || "35SEA3BKkK6478u9ZhBDqSZCzhK1VBFY3QV2Rp6HqTf6");
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const r = validateCreateInput({ name: "Sol New", symbol: "SNEW", description: "", imageUrl: IMG, supply: "1000", decimals: 6, revokeFreeze: false });
  assert.ok(r.ok);
  if (!r.ok) return;
  const create = buildCreateTokenInstructions({ payer, owner, mint, input: r.value, rawAmount: r.rawAmount, metadataUri: IMG, mintRentLamports: await conn.getMinimumBalanceForRentExemption(82) });
  const md: MetadataAccount = { updateAuthority: owner.toBase58(), mint: mint.toBase58(), name: "Sol New", symbol: "SNEW", uri: IMG, sellerFeeBasisPoints: 0, creators: null, primarySaleHappened: false, isMutable: true, collection: null, uses: null };
  const recipient = Keypair.generate().publicKey;
  const mintMore = buildMintMoreInstructions({ payer, authority: owner, mint, recipient, rawAmount: BigInt(5), programId: TOKEN_PROGRAM_ID }).slice(2);
  const ixs = [
    ...create,
    updateMetadataInstruction(metadataPda(mint), owner, encodeUpdateMetadataV2({ data: nextDataV2(md, "Renamed", "RNM", IMG) })),
    ...mintMore,
    ...buildRevokeInstructions({ authority: owner, mint, kind: "mint", programId: TOKEN_PROGRAM_ID }).slice(2),
    ...buildRevokeInstructions({ authority: owner, mint, kind: "freeze", programId: TOKEN_PROGRAM_ID }).slice(2),
    updateMetadataInstruction(metadataPda(mint), owner, encodeUpdateMetadataV2({ data: null, isMutable: false })),
  ];
  const { blockhash } = await conn.getLatestBlockhash();
  const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage());
  const sim = await conn.simulateTransaction(vtx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: { encoding: "base64", addresses: [metadataPda(mint).toBase58()] },
  });
  if (sim.value.err) console.log(sim.value.logs);
  assert.equal(sim.value.err, null);
  const acct = sim.value.accounts![0]!;
  const after = decodeMetadata(new Uint8Array(Buffer.from(acct.data[0], "base64")));
  assert.equal(after.name, "Renamed");
  assert.equal(after.symbol, "RNM");
  assert.equal(after.isMutable, false);
  console.log(`  manage sim ok: CU=${sim.value.unitsConsumed}, txBytes=${vtx.serialize().length}`);
});

/* ------------------------------------------------------------------ */
/* Burn                                                                */
/* ------------------------------------------------------------------ */

test("burn: non-authority holders are allowed", () => {
  const holder = Keypair.generate().publicKey.toBase58();
  const revoked = { mintAuthority: null, freezeAuthority: null, metadata: { updateAuthority: holder, isMutable: false } };
  const cap = capabilitiesFor(revoked, holder);
  assert.ok(Object.values(cap).every((v) => !v));
  assert.equal(canDo(cap, "burn"), true);
  assert.ok(MANAGE_ACTIONS.includes("burn"));
});

test("burn: validation + BigInt math", () => {
  const bal = (raw: string, frozen = false): HolderBalance => ({ account: Keypair.generate().publicKey.toBase58(), raw, ui: "", frozen });
  const ok = validateBurn("1.5", 6, bal("2000000"));
  assert.ok(ok.ok && ok.raw === BigInt(1_500_000));
  const all = validateBurn("2", 6, bal("2000000"));
  assert.ok(all.ok && all.raw === BigInt(2_000_000));
  const over = validateBurn("2.000001", 6, bal("2000000"));
  assert.ok(!over.ok && /Not enough/.test(over.error));
  const none = validateBurn("1", 6, emptyBalance());
  assert.ok(!none.ok && /doesn't hold/.test(none.error));
  const missing = validateBurn("1", 6, null);
  assert.ok(!missing.ok);
  const frozen = validateBurn("1", 6, bal("2000000", true));
  assert.ok(!frozen.ok && /frozen/.test(frozen.error));
  for (const bad of ["0", "", "-1", "1e3", "0.0000001", "abc"]) assert.equal(validateBurn(bad, 6, bal("2000000")).ok, false);
  // large balances beyond Number precision stay exact
  const big = "18446744073709551615";
  const b = validateBurn(big, 0, bal(big));
  assert.ok(b.ok && b.raw === U64_MAX);
  assert.equal(validateBurn("18446744073709551615", 0, bal("18446744073709551614")).ok, false);
});

test("burn: percentage chips round down exactly", () => {
  assert.equal(percentOfRaw(BigInt(1000), 10), BigInt(100));
  assert.equal(percentOfRaw("999", 25), BigInt(249));
  assert.equal(percentOfRaw(BigInt(7), 50), BigInt(3));
  assert.equal(percentOfRaw("12345", 100), BigInt(12345));
  assert.equal(percentOfRaw(U64_MAX, 50), U64_MAX / BigInt(2));
  assert.equal(percentOfRaw(BigInt(5), 10), BigInt(0));
  assert.equal(percentOfRaw("5", 0), BigInt(0));
});

test("burn: BurnChecked instruction for SPL Token and Token-2022", () => {
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const ata = Keypair.generate().publicKey;
    const ixs = buildBurnInstructions({ owner, mint, ownerAta: ata, rawAmount: BigInt("12345678901234567"), decimals: 6, programId });
    assert.equal(ixs.length, 3);
    const burn = ixs[2]!;
    assert.ok(burn.programId.equals(programId));
    assert.equal(burn.data[0], 15); // BurnChecked
    assert.equal(Buffer.from(burn.data).readBigUInt64LE(1), BigInt("12345678901234567"));
    assert.equal(burn.data[9], 6); // decimals
    assert.ok(burn.keys[0]!.pubkey.equals(ata) && burn.keys[0]!.isWritable);
    assert.ok(burn.keys[1]!.pubkey.equals(mint) && burn.keys[1]!.isWritable);
    assert.ok(burn.keys[2]!.pubkey.equals(owner) && burn.keys[2]!.isSigner);
  }
});

test("burn: mainnet simulation, create then burn (MANAGE_SIM=1)", { skip: process.env.MANAGE_SIM !== "1" }, async () => {
  const conn = new Connection(process.env.SIM_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
  const payer = new PublicKey(process.env.SIM_PAYER || "35SEA3BKkK6478u9ZhBDqSZCzhK1VBFY3QV2Rp6HqTf6");
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  // revokeMint: the holder can still burn after mint authority is gone.
  const r = validateCreateInput({ name: "Sol New", symbol: "SNEW", description: "", imageUrl: IMG, supply: "1000", decimals: 6, revokeMint: true });
  assert.ok(r.ok);
  if (!r.ok) return;
  const create = buildCreateTokenInstructions({ payer, owner, mint, input: r.value, rawAmount: r.rawAmount, metadataUri: IMG, mintRentLamports: await conn.getMinimumBalanceForRentExemption(82) });
  const ata = getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID);
  const burn = buildBurnInstructions({ owner, mint, ownerAta: ata, rawAmount: percentOfRaw(r.rawAmount, 50), programId: TOKEN_PROGRAM_ID, decimals: 6 }).slice(2);
  const { blockhash } = await conn.getLatestBlockhash();
  const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [...create, ...burn] }).compileToLegacyMessage());
  const pre = await conn.getBalance(payer);
  const sim = await conn.simulateTransaction(vtx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: { encoding: "base64", addresses: [payer.toBase58(), mint.toBase58(), ata.toBase58()] },
  });
  if (sim.value.err) console.log(sim.value.logs);
  assert.equal(sim.value.err, null);
  const [payerPost, mintPost, ataPost] = sim.value.accounts!;
  // Mint supply (offset 36, u64 LE) and holder balance (offset 64) are both halved from 1000 * 10^6.
  const u64 = (b64: string, off: number) => Buffer.from(b64, "base64").readBigUInt64LE(off);
  assert.equal(u64(mintPost!.data[0], 36), r.rawAmount / BigInt(2));
  assert.equal(u64(ataPost!.data[0], 64), r.rawAmount / BigInt(2));
  console.log(`  burn sim ok: payer cost=${(pre - payerPost!.lamports) / 1e9} SOL (create included), CU=${sim.value.unitsConsumed}, txBytes=${vtx.serialize().length}`);
});
