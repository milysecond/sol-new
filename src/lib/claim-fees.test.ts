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
