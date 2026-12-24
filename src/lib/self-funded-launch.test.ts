/**
 * User-pays-rent ("self-funded") launch fallback unit tests.
 * Covers:
 *  (a) devWk above reserve floor -> free sponsored launch
 *  (b) devWk at/below reserve floor -> auto-fallback to user-pays-rent for Curve & Flat
 *  (c) tx verification rejecting any attempt to make devWk pay or sign in self-funded mode
 *  (d) Solana v1 (SIMD-0385) + legacy tx compatibility, including user-signs-first cosign without devWk
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  CURVE_SELF_FUNDED_RENT_LAMPORTS,
  FLAT_SELF_FUNDED_RENT_LAMPORTS,
  SELF_FUNDED_FEE_BUFFER_LAMPORTS,
  SELF_FUNDED_FLOOR_LAMPORTS,
  computeShortfall,
  curveSelfFundedRequired,
  decideSelfFunded,
  flatSelfFundedRequired,
  fundingModeFor,
  insufficientSolMessage,
  insufficientSolPayload,
  rentSolLabel,
  selfFundedBannerCopy,
  sponsorBelowFloor,
  freeDailyQuota,
  dailyFreeLimitReached,
  nextUtcMidnightIso,
  utcDayStartSec,
  formatResetCountdown,
  freeCounterLabel,
  FREE_DAILY_LIMIT,
} from "./self-funded-launch";
import {
  CURVE_SPONSOR,
  DBC_INIT_SPL_POOL_DISC,
  DBC_PARTNER_CONFIG_MAINNET,
  DBC_PROGRAM_ID,
  verifyCurveTx,
} from "./curve-launch";
import {
  METADATA_PROGRAM_ID,
  TxVerifyError,
  WSOL_MINT_ADDRESS,
  verifyCreateTx,
  verifyCreateV1Tx,
} from "./verify-tx";
import {
  CREATE_CU_LIMIT,
  CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
  CREATE_V1_PRIORITY_FEE_LAMPORTS,
  buildCreateTokenInstructions,
  validateCreateInput,
} from "./create-token/token";
import { buildFlatLaunchFeeInstruction } from "./flat-launch-fee";
import { COMPUTE_BUDGET_PROGRAM_ID, buildV1Transaction, signV1Transaction } from "./solana-v1-tx";
import { cosignUserSignedTx, sealCosignToken } from "./cosign-token";

const FEE = 8_000_000;
const IMG = "https://gateway.irys.xyz/7dswRSuMCgFbUHTxmubyyjUGvprV6DuDTSeaxoBRXrXb";
const BLOCKHASH = "11111111111111111111111111111111";
const createInput = {
  name: "Sol New",
  symbol: "SNEW",
  description: "self-funded test",
  imageUrl: IMG,
  supply: "1,000,000,000",
  decimals: 6,
};

function mkLegacy(feePayer: PublicKey, ixs: TransactionInstruction[]): Transaction {
  const tx = new Transaction({ feePayer, blockhash: BLOCKHASH, lastValidBlockHeight: 1 }).add(...ixs);
  return Transaction.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
}

function buildDbcIx(opts: {
  user: PublicKey;
  payer: PublicKey;
  mint: PublicKey;
  pool: PublicKey;
  config?: PublicKey;
  extraKeys?: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[];
}) {
  const data = new Uint8Array(62);
  for (let i = 0; i < 8; i++) data[i] = parseInt(DBC_INIT_SPL_POOL_DISC.slice(i * 2, i * 2 + 2), 16);
  const rnd = () => Keypair.generate().publicKey;
  const baseKeys = [
    opts.config ?? DBC_PARTNER_CONFIG_MAINNET,
    rnd(),
    opts.user,
    opts.mint,
    WSOL_MINT_ADDRESS,
    opts.pool,
    rnd(),
    rnd(),
    rnd(),
    METADATA_PROGRAM_ID,
    opts.payer,
    TOKEN_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    SystemProgram.programId,
    rnd(),
    DBC_PROGRAM_ID,
  ];
  const keys = baseKeys.map((pubkey, idx) => ({
    pubkey,
    isSigner: idx === 2 || idx === 3 || idx === 10,
    isWritable: idx === 3 || idx === 5 || idx === 10,
  }));
  if (opts.extraKeys) keys.push(...opts.extraKeys);
  return new TransactionInstruction({ programId: DBC_PROGRAM_ID, keys, data: Buffer.from(data) });
}

/* ---------- (a) & (b): floor decision & shortfall helpers ---------- */

test("above floor -> sponsored; at or below floor -> self-funded fallback", () => {
  assert.equal(sponsorBelowFloor(SELF_FUNDED_FLOOR_LAMPORTS + 1), false);
  assert.equal(sponsorBelowFloor(100_000_000), false);
  assert.equal(decideSelfFunded(SELF_FUNDED_FLOOR_LAMPORTS + 1, false), false);
  assert.equal(fundingModeFor(false), "sponsored");

  // At or below floor triggers automatic fallback
  assert.equal(sponsorBelowFloor(SELF_FUNDED_FLOOR_LAMPORTS), true);
  assert.equal(sponsorBelowFloor(SELF_FUNDED_FLOOR_LAMPORTS - 1), true);
  assert.equal(sponsorBelowFloor(0), true);
  assert.equal(sponsorBelowFloor(Number.NaN), true);
  assert.equal(decideSelfFunded(SELF_FUNDED_FLOOR_LAMPORTS, undefined), true);
  assert.equal(decideSelfFunded(10_000_000, false), true);
  assert.equal(fundingModeFor(true), "user");

  // Explicit opt-in also enables self-funded even when sponsor is funded
  assert.equal(decideSelfFunded(500_000_000, true), true);
});

test("shortfall math, payload shape, and banner copy", () => {
  const curveReq = curveSelfFundedRequired();
  assert.equal(curveReq, CURVE_SELF_FUNDED_RENT_LAMPORTS + SELF_FUNDED_FEE_BUFFER_LAMPORTS);
  assert.equal(computeShortfall(curveReq, curveReq), null);
  const shortCurve = computeShortfall(curveReq, 5_000_000);
  assert.ok(shortCurve);
  assert.equal(shortCurve.shortfallLamports, curveReq - 5_000_000);
  const payload = insufficientSolPayload("curve", shortCurve);
  assert.equal(payload.ok, false);
  assert.equal(payload.code, "INSUFFICIENT_SOL");
  assert.equal(payload.selfFunded, true);
  assert.equal(payload.fundingMode, "user");
  assert.match(payload.error, /network rent/);

  const flatReq = flatSelfFundedRequired(FEE);
  assert.equal(flatReq, FEE + FLAT_SELF_FUNDED_RENT_LAMPORTS + SELF_FUNDED_FEE_BUFFER_LAMPORTS);
  const shortFlat = computeShortfall(flatReq, FEE);
  assert.ok(shortFlat);
  assert.match(insufficientSolMessage("flat", shortFlat), /\$1 Flat fee \+ network rent/);

  assert.equal(rentSolLabel(CURVE_SELF_FUNDED_RENT_LAMPORTS), "~0.016 SOL");
  assert.match(selfFundedBannerCopy("curve"), /~0\.016 SOL network rent/);
  assert.match(selfFundedBannerCopy("flat"), /~0\.015 SOL network rent \+ \$1 launch fee/);
});

/* ---------- (c): Curve self-funded verification & devWk protection ---------- */

test("Curve self-funded: valid user-paid tx verifies; sponsored tx rejected when selfFunded=true", () => {
  const user = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const pool = Keypair.generate().publicKey;

  const validSelfFunded = mkLegacy(user, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }),
    buildDbcIx({ user, payer: user, mint, pool }),
  ]);

  verifyCurveTx(validSelfFunded, { user, mint, pool, sponsor: CURVE_SPONSOR, selfFunded: true });

  // Same self-funded tx MUST be rejected if client expects a free sponsored launch
  assert.throws(
    () => verifyCurveTx(validSelfFunded, { user, mint, pool, sponsor: CURVE_SPONSOR, selfFunded: false }),
    /fee payer is not sol.new's sponsor/,
  );

  // Attempt to make devWk the fee payer in self-funded mode is rejected
  const devFeePayer = mkLegacy(CURVE_SPONSOR, [buildDbcIx({ user, payer: user, mint, pool })]);
  assert.throws(
    () => verifyCurveTx(devFeePayer, { user, mint, pool, sponsor: CURVE_SPONSOR, selfFunded: true }),
    /fee payer is not your wallet/,
  );

  // Attempt to make devWk the DBC rent payer in self-funded mode is rejected
  const devRentPayer = mkLegacy(user, [buildDbcIx({ user, payer: CURVE_SPONSOR, mint, pool })]);
  assert.throws(
    () => verifyCurveTx(devRentPayer, { user, mint, pool, sponsor: CURVE_SPONSOR, selfFunded: true }),
    /curve rent would not be paid by your wallet/,
  );

  // Attempt to smuggle devWk as a writable account in self-funded mode is rejected
  const devWritable = mkLegacy(user, [
    buildDbcIx({
      user,
      payer: user,
      mint,
      pool,
      extraKeys: [{ pubkey: CURVE_SPONSOR, isSigner: false, isWritable: true }],
    }),
  ]);
  assert.throws(
    () => verifyCurveTx(devWritable, { user, mint, pool, sponsor: CURVE_SPONSOR, selfFunded: true }),
    /involves sol.new's sponsor/,
  );
});

/* ---------- (c) & (d): Flat self-funded verification (legacy + Solana v1) ---------- */

test("Flat self-funded: legacy AND Solana v1 txs verify; devWk paying/signing is rejected", () => {
  const user = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const dev = CURVE_SPONSOR;
  const parsed = validateCreateInput(createInput);
  assert.ok(parsed.ok);

  const selfFundedIxs = [
    ...buildCreateTokenInstructions({
      payer: user,
      owner: user,
      mint,
      input: parsed.value,
      rawAmount: parsed.rawAmount,
      metadataUri: IMG,
      mintRentLamports: 1_461_600,
    }),
    buildFlatLaunchFeeInstruction(user, FEE),
  ];

  const expectSelf = {
    user,
    mint,
    decimals: parsed.value.decimals,
    rawSupply: parsed.rawAmount,
    revokeMint: parsed.value.revokeMint,
    revokeFreeze: parsed.value.revokeFreeze,
    lockMetadata: parsed.value.lockMetadata,
    feeLamports: FEE,
    selfFunded: true,
  };

  // 1. Legacy self-funded tx passes
  const legacySelf = mkLegacy(user, selfFundedIxs);
  verifyCreateTx(legacySelf, expectSelf);

  // 2. Solana v1 (SIMD-0385) self-funded tx passes
  const v1Ixs = selfFundedIxs.filter((ix) => ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID);
  const v1Self = buildV1Transaction({
    feePayer: user,
    recentBlockhash: BLOCKHASH,
    instructions: v1Ixs,
    config: {
      computeUnitLimit: CREATE_CU_LIMIT,
      priorityFeeLamports: CREATE_V1_PRIORITY_FEE_LAMPORTS,
      loadedAccountsDataSizeLimit: CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
    },
    signers: [],
    requireAllSignatures: false,
  });
  verifyCreateV1Tx(v1Self.raw, expectSelf);
  verifyCreateTx(v1Self.base64, expectSelf);

  // 3. Reject self-funded tx when client expects sponsored (both legacy & v1)
  assert.throws(
    () => verifyCreateTx(legacySelf, { ...expectSelf, selfFunded: false }),
    (e: unknown) => e instanceof TxVerifyError && /network fee to your wallet/.test(e.message),
  );
  assert.throws(
    () => verifyCreateV1Tx(v1Self.raw, { ...expectSelf, selfFunded: false }),
    (e: unknown) => e instanceof TxVerifyError && /network fee to your wallet/.test(e.message),
  );

  // 4. Reject sponsored tx (devWk pays) when selfFunded=true (both legacy & v1)
  const sponsoredIxs = [
    ...buildCreateTokenInstructions({
      payer: dev,
      owner: user,
      mint,
      input: parsed.value,
      rawAmount: parsed.rawAmount,
      metadataUri: IMG,
      mintRentLamports: 1_461_600,
    }),
    buildFlatLaunchFeeInstruction(user, FEE),
  ];
  const legacySponsored = mkLegacy(dev, sponsoredIxs);
  assert.throws(
    () => verifyCreateTx(legacySponsored, expectSelf),
    (e: unknown) => e instanceof TxVerifyError && /fee payer is not your wallet/.test(e.message),
  );

  const v1Sponsored = buildV1Transaction({
    feePayer: dev,
    recentBlockhash: BLOCKHASH,
    instructions: sponsoredIxs.filter((ix) => ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID),
    config: {
      computeUnitLimit: CREATE_CU_LIMIT,
      priorityFeeLamports: CREATE_V1_PRIORITY_FEE_LAMPORTS,
      loadedAccountsDataSizeLimit: CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
    },
    signers: [],
    requireAllSignatures: false,
  });
  assert.throws(
    () => verifyCreateV1Tx(v1Sponsored.raw, expectSelf),
    (e: unknown) => e instanceof TxVerifyError && /fee payer is not your wallet/.test(e.message),
  );

  // 5. Reject hybrid attack: user is feePayer, but devWk funds the mint CreateAccount
  const hybridIxs = [...selfFundedIxs];
  const createIdx = hybridIxs.findIndex((ix) => ix.programId.equals(SystemProgram.programId));
  assert.ok(createIdx >= 0);
  hybridIxs[createIdx] = SystemProgram.createAccount({
    fromPubkey: dev,
    newAccountPubkey: mint,
    lamports: 1_461_600,
    space: 82,
    programId: TOKEN_PROGRAM_ID,
  });
  const hybridLegacy = mkLegacy(user, hybridIxs);
  assert.throws(
    () => verifyCreateTx(hybridLegacy, expectSelf),
    (e: unknown) => e instanceof TxVerifyError && /signatures from accounts other than|unexpected account/.test(e.message),
  );
  const hybridV1 = buildV1Transaction({
    feePayer: user,
    recentBlockhash: BLOCKHASH,
    instructions: hybridIxs.filter((ix) => ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID),
    config: {
      computeUnitLimit: CREATE_CU_LIMIT,
      priorityFeeLamports: CREATE_V1_PRIORITY_FEE_LAMPORTS,
      loadedAccountsDataSizeLimit: CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
    },
    signers: [],
    requireAllSignatures: false,
  });
  assert.throws(
    () => verifyCreateV1Tx(hybridV1.raw, expectSelf),
    (e: unknown) => e instanceof TxVerifyError && /signatures from accounts other than|unexpected account/.test(e.message),
  );
});

/* ---------- (d): cosign without devWk for legacy & Solana v1 ---------- */

test("self-funded cosign signs ONLY with ephemeral mint (never loads devWk) for legacy & v1", async () => {
  const prevSecret = process.env.COSIGN_SECRET;
  process.env.COSIGN_SECRET = "test-secret-for-self-funded-launch-unit-tests-32b";
  try {
    const user = Keypair.generate();
    const mint = Keypair.generate();
    const parsed = validateCreateInput(createInput);
    assert.ok(parsed.ok);

    const ixs = [
      ...buildCreateTokenInstructions({
        payer: user.publicKey,
        owner: user.publicKey,
        mint: mint.publicKey,
        input: parsed.value,
        rawAmount: parsed.rawAmount,
        metadataUri: IMG,
        mintRentLamports: 1_461_600,
      }),
      buildFlatLaunchFeeInstruction(user.publicKey, FEE),
    ];

    const neverLoadSponsor = () => {
      throw new Error("devWk must NOT be loaded for a self-funded launch");
    };

    // Legacy self-funded cosign
    const legacyTx = mkLegacy(user.publicKey, ixs);
    const legacyToken = await sealCosignToken({
      tx: legacyTx,
      userPubkey: user.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });
    legacyTx.partialSign(user);
    const legacyOut = await cosignUserSignedTx({
      txBase64: legacyTx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      cosignToken: legacyToken,
      loadSponsor: neverLoadSponsor,
    });
    assert.equal(legacyOut.txVersion, "legacy");
    assert.ok(legacyOut.signedTx?.verifySignatures(true));

    // Solana v1 self-funded cosign
    const v1Ixs = ixs.filter((ix) => ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID);
    const v1Unsigned = buildV1Transaction({
      feePayer: user.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: v1Ixs,
      config: {
        computeUnitLimit: CREATE_CU_LIMIT,
        priorityFeeLamports: CREATE_V1_PRIORITY_FEE_LAMPORTS,
        loadedAccountsDataSizeLimit: CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
      },
      signers: [],
      requireAllSignatures: false,
    });
    const v1Token = await sealCosignToken({
      v1Tx: v1Unsigned,
      userPubkey: user.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });
    const userSignedV1 = signV1Transaction(v1Unsigned.raw, user);
    const v1Out = await cosignUserSignedTx({
      txBase64: Buffer.from(userSignedV1).toString("base64"),
      cosignToken: v1Token,
      loadSponsor: neverLoadSponsor,
    });
    assert.equal(v1Out.txVersion, "v1");
    assert.ok(v1Out.signature.length > 30);
  } finally {
    if (prevSecret === undefined) delete process.env.COSIGN_SECRET;
    else process.env.COSIGN_SECRET = prevSecret;
  }
});

test("daily free quota: 24 per UTC day, remaining decrements, never negative", () => {
  const now = Date.parse("2026-12-24T05:30:00.000Z");
  assert.equal(FREE_DAILY_LIMIT, 24);
  for (let used = 0; used <= 23; used++) {
    const q = freeDailyQuota(used, now);
    assert.equal(q.freeDailyLimit, 24);
    assert.equal(q.freeUsedToday, used);
    assert.equal(q.freeRemainingToday, 24 - used);
    assert.equal(dailyFreeLimitReached(used), false, used + " used -> sponsored allowed");
  }
  const full = freeDailyQuota(24, now);
  assert.equal(full.freeRemainingToday, 0);
  assert.equal(dailyFreeLimitReached(24), true);
  assert.equal(freeDailyQuota(30, now).freeRemainingToday, 0);
  assert.equal(freeDailyQuota(-3, now).freeUsedToday, 0);
});

test("next UTC midnight reset + countdown formatting", () => {
  assert.equal(nextUtcMidnightIso(Date.parse("2026-12-24T00:57:00.000Z")), "2026-12-25T00:00:00.000Z");
  assert.equal(nextUtcMidnightIso(Date.parse("2026-12-31T23:59:59.000Z")), "2027-01-01T00:00:00.000Z");
  assert.equal(nextUtcMidnightIso(Date.parse("2026-12-25T00:00:00.000Z")), "2026-12-26T00:00:00.000Z");
  assert.equal(utcDayStartSec(Date.parse("2026-12-24T23:59:59.000Z")), Date.parse("2026-12-24T00:00:00.000Z") / 1000);
  // Melbourne 24 Dec 11:57 AEDT = 00:57 UTC -> 23h 03m left
  assert.equal(formatResetCountdown(Date.parse("2026-12-25T00:00:00.000Z") - Date.parse("2026-12-24T00:57:00.000Z")), "23h 03m");
  assert.equal(formatResetCountdown((11 * 3600 + 42 * 60) * 1000), "11h 42m");
  assert.equal(formatResetCountdown((42 * 60 + 5) * 1000), "42m 05s");
  assert.equal(formatResetCountdown(9_000), "9s");
  assert.equal(formatResetCountdown(-5), "0s");
  assert.equal(freeCounterLabel(24), "24 / 24 free launches left today");
  assert.equal(freeCounterLabel(0), "0 / 24 free launches left today");
});

test("daily-limit banner copy explains the 24/day cap; default copy unchanged", () => {
  assert.match(selfFundedBannerCopy("curve", undefined, "daily_limit"), /^Today's 24 free launches are used up — you'll pay ~0\.016 SOL network rent/);
  assert.match(selfFundedBannerCopy("flat", undefined, "daily_limit"), /used up — you'll pay ~0\.015 SOL network rent \+ \$1 launch fee/);
  assert.match(selfFundedBannerCopy("curve", undefined, "low_balance"), /^Free launch treasury is temporarily empty/);
});
