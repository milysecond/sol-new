import { test } from "node:test";
import assert from "node:assert/strict";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  ATA_PROGRAM,
  CLAIM_CONFIGS,
  CLAIM_VAULT,
  TOKEN_PROGRAM,
  WSOL_MINT,
  ClaimSelectionError,
  applyClaimSelection,
  chunk,
  claimHostRewrite,
  formatSolGrouped,
  parseClaimSelection,
  poolMatchesQuery,
  filterOwnedPools,
  formatSol,
  hasPerm,
  isClaimHost,
  isClaimable,
  parsePoolAccount,
  sortPools,
  totalClaimableLamports,
  PERM_INITIATE,
  type ClaimPool,
} from "./claim-fees";
import {
  buildClaimProposalInstructions,
  compactClaimInstructions,
  compileOuter,
  versionedTxSize,
} from "./claim-fees-server";

const pk = (s: string) => new PublicKey(s);
const V1 = "8G4yr6Q7wHvpRBGj1u9ZisY9Q95HNAxBQknaqUNanpvA";
const V2 = "7GtJJT6zAo3XP5uFLNWvGXnbMhUHizMTNbaWtavTU3FV";
const V3 = "7p11CRFdqEWodJxkG9AJguy9fFPpoWYpcnL1jRG2Qpoz";
const MINT_A = "EU5rmLBt9Pgiy73RR4oeHJVPpG3VhcpzMdJQQnroCMqB";

test("CLAIM_CONFIGS includes v1, v2 and active v3 configs", () => {
  assert.deepEqual(CLAIM_CONFIGS, [
    { key: V1, label: "v1" },
    { key: V2, label: "v2" },
    { key: V3, label: "v3" },
  ]);
});

test("parsePoolAccount normalises fees and graduation", () => {
  const p = parsePoolAccount(
    "4nMr6cTfXqUYtPeTkKqKZtU7F2MKYzBrU2MGRe8y9dUL",
    { config: pk(V1), baseMint: pk(MINT_A), partnerQuoteFee: { toString: () => "3497836322" }, partnerBaseFee: { toString: () => "0" }, isMigrated: 0 },
    "v1",
  );
  assert.equal(p.partnerQuoteFee, "3497836322");
  assert.equal(p.config, V1);
  assert.equal(p.baseMint, MINT_A);
  assert.equal(p.graduated, false);
  assert.equal(isClaimable(p), true);
  const g = parsePoolAccount("x", { config: pk(V2), baseMint: pk(MINT_A), partnerQuoteFee: { toString: () => "0" }, partnerBaseFee: { toString: () => "0" }, isMigrated: 1 }, "v2");
  assert.equal(g.graduated, true);
  assert.equal(isClaimable(g), false);
});

const pool = (id: string, config: string, fee: string): ClaimPool => ({
  pool: id, config, configLabel: "", baseMint: MINT_A, name: "", symbol: "", icon: null,
  partnerQuoteFee: fee, partnerBaseFee: "0", graduated: false,
});

test("filterOwnedPools keeps only configs whose fee claimer is the vault", () => {
  const pools = [pool("a", V1, "5"), pool("b", V2, "1"), pool("c", MINT_A, "9")];
  const out = filterOwnedPools(pools, [
    { key: V1, feeClaimer: CLAIM_VAULT },
    { key: V2, feeClaimer: MINT_A },
  ]);
  assert.deepEqual(out.map((p) => p.pool), ["a"]);
});

test("totals, sorting and chunking (max 2 pools per proposal)", () => {
  const pools = [pool("a", V1, "777799855"), pool("b", V1, "3497836322"), pool("c", V1, "2167200046")];
  assert.equal(totalClaimableLamports(pools).toString(), "6442836223");
  assert.deepEqual(sortPools(pools).map((p) => p.pool), ["b", "c", "a"]);
  assert.deepEqual(chunk(sortPools(pools)).map((g) => g.map((p) => p.pool)), [["b", "c"], ["a"]]);
  assert.deepEqual(chunk([1]), [[1]]);
  assert.equal(formatSol("6442836223"), "6.4428");
});

test("permissions", () => {
  assert.equal(hasPerm(7, PERM_INITIATE), true);
  assert.equal(hasPerm(2, PERM_INITIATE), false);
});

test("claim host routing", () => {
  assert.equal(isClaimHost("claim.sol.new"), true);
  assert.equal(isClaimHost("CLAIM.sol.new:443"), true);
  assert.equal(isClaimHost("sol.new"), false);
  assert.equal(isClaimHost("claim.sol.new:8799"), true);
  assert.equal(isClaimHost("claim.sol.new:443"), true);
  assert.equal(isClaimHost(" claim.sol.new ".trim()), true);
  assert.equal(isClaimHost("claim.sol.new.evil.com"), false);
  assert.equal(isClaimHost("notclaim.sol.new"), false);
  assert.equal(isClaimHost(null), false);
  assert.equal(claimHostRewrite("/"), "/claim-fees");
  assert.equal(claimHostRewrite("/api/claim-fees"), null);
  assert.equal(claimHostRewrite("/api/tx/send"), null);
  assert.equal(claimHostRewrite("/_next/static/x.js"), null);
});

function ix(program: string, keys: string[], data: number[]) {
  return new TransactionInstruction({
    programId: pk(program),
    keys: keys.map((k) => ({ pubkey: pk(k), isSigner: false, isWritable: true })),
    data: Buffer.from(data),
  });
}

test("compactClaimInstructions keeps one wSOL create and one final close", () => {
  const vault = CLAIM_VAULT;
  const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
  const baseAta = (mint: string) => ix(ATA_PROGRAM, [vault, vault, vault, mint, "11111111111111111111111111111111", TOKEN_PROGRAM], [1]);
  const wsolAta = () => ix(ATA_PROGRAM, [vault, vault, vault, WSOL_MINT, "11111111111111111111111111111111", TOKEN_PROGRAM], [1]);
  const claim = () => ix(DBC, [vault], [1, 2, 3]);
  const close = () => ix(TOKEN_PROGRAM, [vault, vault, vault], [9]);
  const m2 = "5XQcCrVy57V4iP2u8PateCGk3a1DHfEKMSPagPJMYniG";
  const out = compactClaimInstructions([
    [baseAta(MINT_A), wsolAta(), claim(), close()],
    [baseAta(m2), wsolAta(), claim(), close()],
  ]);
  assert.equal(out.length, 6);
  assert.equal(out.filter((i) => i.programId.toBase58() === ATA_PROGRAM && i.keys[3].pubkey.toBase58() === WSOL_MINT).length, 1);
  assert.equal(out[out.length - 1].programId.toBase58(), TOKEN_PROGRAM);
  assert.equal(out.filter((i) => i.programId.toBase58() === DBC).length, 2);
});

test("proposal instructions: create vault tx + proposal + creator approval", () => {
  const creator = pk("MTSLZDJppGh6xUcnrSSbSQE5fgbvCtQ496MqgQTv8c1");
  const inner = [ix("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", [CLAIM_VAULT], [1])];
  const ixs = buildClaimProposalInstructions({ creator, transactionIndex: BigInt(12), inner, blockhash: "11111111111111111111111111111111" });
  assert.equal(ixs.length, 3);
  const SQDS = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";
  for (const i of ixs) assert.equal(i.programId.toBase58(), SQDS);
  // creator signs all three
  for (const i of ixs) assert.ok(i.keys.some((k) => k.pubkey.equals(creator) && k.isSigner));
  const tx = compileOuter(creator, ixs, "11111111111111111111111111111111");
  assert.equal(tx.message.staticAccountKeys[0].toBase58(), creator.toBase58());
  assert.ok(versionedTxSize(tx) > 200 && versionedTxSize(tx) < 1232);
});

const POOL_A = "4nMr6cTfXqUYtPeTkKqKZtU7F2MKYzBrU2MGRe8y9dUL";
const POOL_B = "G9pKhpZiz86ogMytb83bX4F6Vv9DbdgcXJi2TTr3kp4d";
const POOL_C = "5XQcCrVy57V4iP2u8PateCGk3a1DHfEKMSPagPJMYniG";
const MINT_B = "Hevvn81e8TEAagdJY5fzGJAZVqQs3BtQkRJGCaGLcUoS";
const MINT_C = "Deqi6CBfo2FR2XVZXxSwmcjELy1JdbAXWDNFPzDAbtxW";
const named = (id: string, mint: string, fee: string, name = "", symbol = ""): ClaimPool => ({
  ...pool(id, V1, fee), baseMint: mint, name, symbol,
});
const three = () => [
  named(POOL_A, MINT_A, "3497836322", "Alpha", "ALPHA"),
  named(POOL_B, MINT_B, "2167200046", "Beta", "BETA"),
  named(POOL_C, MINT_C, "0", "Gamma", "GAMMA"),
];
const pick = (input: { pools?: unknown; mints?: unknown } | null) =>
  applyClaimSelection(three(), parseClaimSelection(input)).map((p) => p.pool);

test("selection: no filter keeps every claimable pool (backward compatible)", () => {
  assert.deepEqual(parseClaimSelection(undefined), { filtered: false, pools: [], mints: [] });
  assert.deepEqual(parseClaimSelection({}), { filtered: false, pools: [], mints: [] });
  assert.deepEqual(parseClaimSelection({ pools: null, mints: null }).filtered, false);
  assert.deepEqual(pick(null), [POOL_A, POOL_B]);
  assert.deepEqual(pick({}), [POOL_A, POOL_B]);
});

test("selection: single token by pool or by mint", () => {
  assert.deepEqual(pick({ pools: [POOL_B] }), [POOL_B]);
  assert.deepEqual(pick({ mints: [MINT_A] }), [POOL_A]);
  assert.deepEqual(pick({ pools: [POOL_A, POOL_A] }), [POOL_A]);
});

test("selection: multi-token subset", () => {
  assert.deepEqual(pick({ pools: [POOL_A, POOL_B] }), [POOL_A, POOL_B]);
  assert.deepEqual(pick({ pools: [POOL_B], mints: [MINT_A] }), [POOL_A, POOL_B]);
  // a pool with no claimable fees is not returned even if selected
  assert.deepEqual(pick({ pools: [POOL_A, POOL_C] }), [POOL_A]);
});

test("selection: empty or unmatched selection yields nothing claimable", () => {
  assert.throws(() => pick({ pools: [] }), ClaimSelectionError);
  assert.throws(() => pick({ pools: [], mints: [] }), /Select at least one token/);
  assert.deepEqual(pick({ pools: [POOL_C] }), []);
  assert.deepEqual(pick({ pools: ["5D11hk2mBtbuabhL6EGPsTyBe2kCqt56XSdhTbc4QjrZ"] }), []);
});

test("selection: invalid addresses and shapes are rejected", () => {
  assert.throws(() => parseClaimSelection({ pools: "abc" }), /pools must be a list/);
  assert.throws(() => parseClaimSelection({ pools: ["not-a-key"] }), /Invalid pool address/);
  assert.throws(() => parseClaimSelection({ pools: [123] }), /Invalid pool address/);
  assert.throws(() => parseClaimSelection({ mints: ["0OIl"] }), /Invalid mint address/);
  assert.throws(() => parseClaimSelection({ pools: Array(201).fill(POOL_A) }), /Too many/);
});

test("search matches name, symbol, mint or pool", () => {
  const [a, b] = three();
  assert.equal(poolMatchesQuery(a, ""), true);
  assert.equal(poolMatchesQuery(a, "alph"), true);
  assert.equal(poolMatchesQuery(b, "beta"), true);
  assert.equal(poolMatchesQuery(b, MINT_B.slice(0, 6)), true);
  assert.equal(poolMatchesQuery(b, POOL_B.slice(-5)), true);
  assert.equal(poolMatchesQuery(a, "gamma"), false);
});

test("formatSolGrouped adds thousands commas at >= 1,000 SOL", () => {
  assert.equal(formatSolGrouped("6442836223"), "6.4428");
  assert.equal(formatSolGrouped("1234567890000"), "1,234.5678");
  assert.equal(formatSolGrouped("1234567890000000", 2), "1,234,567.89");
});

// ---- Squads address support ----
import {
  CLAIM_MULTISIG,
  SQUADS_V4_PROGRAM,
  SquadAddressError,
  isSolanaAddress,
  parseSquadAddress,
  poolRowId,
  squadVaultPda,
} from "./claim-fees";
import { resolveSquad } from "./claim-fees-server";
import type { Connection } from "@solana/web3.js";

test("parseSquadAddress: blank means default, valid addresses are trimmed, junk is rejected", () => {
  assert.equal(parseSquadAddress(undefined), null);
  assert.equal(parseSquadAddress(null), null);
  assert.equal(parseSquadAddress(""), null);
  assert.equal(parseSquadAddress("   "), null);
  assert.equal(parseSquadAddress(`  ${CLAIM_MULTISIG} `), CLAIM_MULTISIG);
  assert.equal(parseSquadAddress(CLAIM_VAULT), CLAIM_VAULT);
  for (const bad of ["not-an-address", "0OIl", "abc", CLAIM_MULTISIG + "x", "1".repeat(45)]) {
    assert.throws(() => parseSquadAddress(bad), SquadAddressError, bad);
  }
  assert.throws(() => parseSquadAddress(123), SquadAddressError);
  assert.throws(() => parseSquadAddress([CLAIM_MULTISIG]), SquadAddressError);
  assert.equal(isSolanaAddress(CLAIM_MULTISIG), true);
  assert.equal(isSolanaAddress("nope"), false);
});

test("squadVaultPda derives sol.new vault 0 from the sol.new multisig", () => {
  assert.equal(squadVaultPda(CLAIM_MULTISIG, 0), CLAIM_VAULT);
  assert.equal(squadVaultPda(CLAIM_MULTISIG), CLAIM_VAULT);
  const v1 = squadVaultPda(CLAIM_MULTISIG, 1);
  assert.notEqual(v1, CLAIM_VAULT);
  assert.equal(isSolanaAddress(v1), true);
  // matches the Squads seeds
  const [expected] = PublicKey.findProgramAddressSync(
    [Buffer.from("multisig"), pk(CLAIM_MULTISIG).toBuffer(), Buffer.from("vault"), Uint8Array.from([1])],
    pk(SQUADS_V4_PROGRAM),
  );
  assert.equal(v1, expected.toBase58());
});

test("poolRowId keeps partner rows as the pool and suffixes creator rows", () => {
  const base = named(POOL_A, MINT_A, "100");
  assert.equal(poolRowId(base), POOL_A);
  assert.equal(poolRowId({ ...base, feeKind: "partner" }), POOL_A);
  assert.equal(poolRowId({ ...base, feeKind: "creator" }), `${POOL_A}:creator`);
  assert.notEqual(poolRowId({ ...base, feeKind: "creator" }), poolRowId({ ...base, feeKind: "partner" }));
});

test("selection by row id separates partner and creator rows of the same pool", () => {
  const partner: ClaimPool = { ...named(POOL_A, MINT_A, "100"), feeKind: "partner" };
  const creator: ClaimPool = { ...named(POOL_A, MINT_A, "50"), feeKind: "creator" };
  const other: ClaimPool = { ...named(POOL_B, MINT_B, "10"), feeKind: "partner" };
  const rows = [partner, creator, other];
  const ids = (input: { pools?: unknown }) =>
    applyClaimSelection(rows, parseClaimSelection(input)).map((p) => poolRowId(p));
  assert.deepEqual(ids({ pools: [POOL_A] }), [POOL_A]);
  assert.deepEqual(ids({ pools: [`${POOL_A}:partner`] }), [POOL_A]);
  assert.deepEqual(ids({ pools: [`${POOL_A}:creator`] }), [`${POOL_A}:creator`]);
  assert.deepEqual(ids({ pools: [POOL_A, `${POOL_A}:creator`] }), [POOL_A, `${POOL_A}:creator`]);
  assert.throws(() => parseClaimSelection({ pools: [`${POOL_A}:other`] }), /Invalid pool address/);
  assert.throws(() => parseClaimSelection({ pools: ["bad:creator"] }), /Invalid pool address/);
  assert.throws(() => parseClaimSelection({ mints: [`${MINT_A}:creator`] }), /Invalid mint address/);
});

function fakeConn(owners: Record<string, string | null>): Connection {
  return {
    getAccountInfoAndContext: async (key: PublicKey) => {
      const owner = owners[key.toBase58()];
      return { context: { slot: 1 }, value: owner ? { owner: pk(owner) } : null };
    },
  } as unknown as Connection;
}

test("resolveSquad: default, multisig PDA, sol.new vault, and unresolved vault", async () => {
  const conn = fakeConn({ [CLAIM_MULTISIG]: SQUADS_V4_PROGRAM });
  assert.equal(await resolveSquad(conn, ""), null);
  assert.equal(await resolveSquad(conn, undefined), null);

  const ms = await resolveSquad(conn, CLAIM_MULTISIG);
  assert.deepEqual(ms, {
    input: CLAIM_MULTISIG,
    kind: "multisig",
    multisig: CLAIM_MULTISIG,
    vault: CLAIM_VAULT,
    vaultIndex: 0,
    resolvedFromMultisig: true,
    isDefault: true,
  });

  const vault = await resolveSquad(conn, CLAIM_VAULT);
  assert.equal(vault?.kind, "vault");
  assert.equal(vault?.multisig, CLAIM_MULTISIG);
  assert.equal(vault?.vaultIndex, 0);
  assert.equal(vault?.isDefault, true);

  const v1 = await resolveSquad(conn, squadVaultPda(CLAIM_MULTISIG, 1));
  assert.equal(v1?.multisig, CLAIM_MULTISIG);
  assert.equal(v1?.vaultIndex, 1);
  assert.equal(v1?.isDefault, false);

  const unknownVault = POOL_C;
  const un = await resolveSquad(conn, unknownVault);
  assert.equal(un?.kind, "vault");
  assert.equal(un?.multisig, null);
  assert.equal(un?.vault, unknownVault);
  assert.equal(un?.isDefault, false);

  await assert.rejects(() => resolveSquad(conn, "garbage"), SquadAddressError);
});

test("resolveSquad: a custom multisig PDA resolves to its vault 0", async () => {
  const custom = POOL_B;
  const conn = fakeConn({ [custom]: SQUADS_V4_PROGRAM });
  const r = await resolveSquad(conn, custom);
  assert.equal(r?.kind, "multisig");
  assert.equal(r?.multisig, custom);
  assert.equal(r?.vault, squadVaultPda(custom, 0));
  assert.equal(r?.resolvedFromMultisig, true);
  assert.equal(r?.isDefault, false);
});
