/**
 * Client-side tx verifier tests (audit H-3). Run: npm run test:verify-tx
 * Valid txs come from the real server builders; malicious ones are hand-built.
 * Everything runs offline.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  AuthorityType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createApproveCheckedInstruction,
  createApproveInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  createCloseAccountInstruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { CP_AMM_PROGRAM_ID } from "@meteora-ag/cp-amm-sdk";
import { buildCreateTokenInstructions, metadataPda, validateCreateInput, TOKEN_METADATA_PROGRAM_ID } from "./create-token/token";
import {
  buildBurnInstructions,
  buildMintMoreInstructions,
  buildRevokeInstructions,
  buildUpdateMetadataInstructions,
  type DataV2,
} from "./manage-token/token";
import { assembleDammV2PoolTx } from "./pool/build";
import { DAMM_V2_PROGRAM_ID } from "./pool/damm";
import {
  DAMM_V2_PROGRAM,
  METADATA_PROGRAM_ID,
  TxVerifyError,
  verifyCreateTx,
  verifyManageTx,
  verifyPoolTx,
  type ManageActionName,
  verifyCreateV1Tx,
} from "./verify-tx";
import { buildV1Transaction } from "./solana-v1-tx";

import { FLAT_LAUNCH_FEE_MAX_LAMPORTS, FLAT_LAUNCH_FEE_RECIPIENT, buildFlatLaunchFeeInstruction } from "./flat-launch-fee";
const FEE = 8_000_000;
const treasury = new PublicKey(FLAT_LAUNCH_FEE_RECIPIENT);
const IMG = "https://gateway.irys.xyz/7dswRSuMCgFbUHTxmubyyjUGvprV6DuDTSeaxoBRXrXb";
const kp = () => Keypair.generate().publicKey;
const B = (n: number | string) => BigInt(n);

/** Serialise + parse like the browser does with the server's base64 tx. */
function mk(feePayer: PublicKey, ixs: TransactionInstruction[]): Transaction {
  const tx = new Transaction({ feePayer, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 }).add(...ixs);
  return Transaction.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
}

function blocked(fn: () => void, re: RegExp) {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof TxVerifyError, `expected TxVerifyError, got ${String(e)}`);
    assert.match((e as Error).message, /^Blocked unsafe transaction: /);
    assert.match((e as Error).message, re);
    return true;
  });
}

const budget = () => [
  ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
  ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
];

test("program ids match the repo / SDK constants", () => {
  assert.equal(DAMM_V2_PROGRAM.toBase58(), DAMM_V2_PROGRAM_ID);
  assert.equal(DAMM_V2_PROGRAM.toBase58(), CP_AMM_PROGRAM_ID.toBase58());
  assert.equal(METADATA_PROGRAM_ID.toBase58(), TOKEN_METADATA_PROGRAM_ID.toBase58());
});

/* ------------------------------ /create ------------------------------ */

const createInput = { name: "Sol New", symbol: "snew", description: "hi", imageUrl: IMG, supply: "1,000,000,000", decimals: 6 };

function createTx(flags: Record<string, unknown> = {}) {
  const sponsor = kp();
  const user = kp();
  const mint = kp();
  const r = validateCreateInput({ ...createInput, ...flags });
  assert.ok(r.ok);
  if (!r.ok) throw new Error("bad input");
  const ixs = buildCreateTokenInstructions({ payer: sponsor, owner: user, mint, input: r.value, rawAmount: r.rawAmount, metadataUri: IMG, mintRentLamports: 1_461_600 });
  // $1 Flat launch fee (atomic, creator -> treasury), as /api/create/build adds it.
  ixs.push(buildFlatLaunchFeeInstruction(user, FEE));
  return { sponsor, user, mint, r, ixs, tx: mk(sponsor, ixs) };
}

test("/create: every real builder variant verifies", () => {
  for (const flags of [{}, { revokeMint: true }, { revokeFreeze: false }, { revokeMint: true, revokeFreeze: false, lockMetadata: true }, { decimals: 0, supply: "1" }, { decimals: 9, supply: "1000" }]) {
    const { user, mint, r, tx } = createTx(flags);
    verifyCreateTx(tx, {
      user,
      mint,
      decimals: r.ok ? r.value.decimals : undefined,
      rawSupply: r.ok ? r.rawAmount : undefined,
      revokeMint: r.ok ? r.value.revokeMint : undefined,
      revokeFreeze: r.ok ? r.value.revokeFreeze : undefined,
      lockMetadata: r.ok ? r.value.lockMetadata : undefined,
    });
  }
});

test("/create: rejects unknown program, SOL drain, wrong fee payer", () => {
  const { sponsor, user, mint, ixs } = createTx();
  const evil = new TransactionInstruction({ programId: kp(), keys: [], data: Buffer.from([1]) });
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, evil]), { user, mint }), /program/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, SystemProgram.transfer({ fromPubkey: user, toPubkey: kp(), lamports: 1 })]), { user, mint }), /unexpected address/);
  blocked(
    () => verifyCreateTx(mk(sponsor, [...ixs, SystemProgram.createAccount({ fromPubkey: user, newAccountPubkey: kp(), lamports: 5, space: 0, programId: SystemProgram.programId })]), { user, mint }),
    /take SOL from your wallet/,
  );
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, SystemProgram.assign({ accountPubkey: user, programId: kp() })]), { user, mint }), /system "Assign"/);
  blocked(() => verifyCreateTx(mk(user, ixs), { user, mint }), /fee/);
  blocked(() => verifyCreateTx(new Transaction().add(...ixs), { user, mint }), /fee payer/);
});

test("/create: rejects token theft, approvals, authority swaps, wrong supply", () => {
  const { sponsor, user, mint, r, ixs } = createTx();
  const ata = getAssociatedTokenAddressSync(mint, user, false, TOKEN_PROGRAM_ID);
  const attacker = kp();
  const attackerAta = kp();
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, createTransferInstruction(ata, attackerAta, user, 1)]), { user, mint }), /Transfer/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, createTransferCheckedInstruction(ata, mint, attackerAta, user, 1, 6)]), { user, mint }), /TransferChecked/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, createApproveInstruction(ata, attacker, user, 1)]), { user, mint }), /Approve/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, createApproveCheckedInstruction(ata, mint, attacker, user, 1, 6)]), { user, mint }), /ApproveChecked/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, createCloseAccountInstruction(ata, attacker, user)]), { user, mint }), /CloseAccount/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, createSetAuthorityInstruction(mint, user, AuthorityType.MintTokens, attacker)]), { user, mint }), /reassigns/);
  // mint authority handed to attacker at init time
  const swapped = ixs.map((ix) => {
    if (ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 20) {
      const d = Buffer.from(ix.data);
      attacker.toBuffer().copy(d, 2);
      return new TransactionInstruction({ programId: ix.programId, keys: ix.keys, data: d });
    }
    return ix;
  });
  blocked(() => verifyCreateTx(mk(sponsor, swapped), { user, mint }), /mint authority/);
  // supply minted to someone else / wrong amount / wrong mint
  const toAttacker = ixs.slice(0, -1).concat(createMintToInstruction(mint, attackerAta, user, B(1), [], TOKEN_PROGRAM_ID));
  blocked(() => verifyCreateTx(mk(sponsor, toAttacker), { user, mint }), /somewhere other/);
  blocked(() => verifyCreateTx(mk(sponsor, ixs), { user, mint, rawSupply: (r.ok ? r.rawAmount : B(0)) - B(1) }), /supply/);
  blocked(() => verifyCreateTx(mk(sponsor, ixs), { user, mint: kp() }), /./);
  blocked(() => verifyCreateTx(mk(sponsor, ixs), { user, mint, revokeMint: true }), /mint-authority/);
  blocked(() => verifyCreateTx(mk(sponsor, ixs), { user, mint, lockMetadata: true }), /lock/);
  // duplicated mint steps
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, ixs[ixs.length - 2]!]), { user, mint }), /exact steps/);
});

/* ------------------------------ /manage ------------------------------ */

const dataV2 = (n = "A"): DataV2 => ({ name: n, symbol: "S", uri: IMG, sellerFeeBasisPoints: 250, creators: [{ address: kp().toBase58(), verified: false, share: 100 }], collection: null, uses: null });

function manageTxs(programId = TOKEN_PROGRAM_ID) {
  const sponsor = kp();
  const user = kp();
  const mint = kp();
  const recipient = kp();
  const userAta = getAssociatedTokenAddressSync(mint, user, false, programId);
  const mk_ = (ixs: TransactionInstruction[]) => mk(sponsor, ixs);
  return {
    sponsor,
    user,
    mint,
    recipient,
    userAta,
    update: mk_(buildUpdateMetadataInstructions({ metadata: metadataPda(mint), authority: user, data: dataV2(), lock: false })),
    lock: mk_(buildUpdateMetadataInstructions({ metadata: metadataPda(mint), authority: user, data: null, lock: true })),
    mintSelf: mk_(buildMintMoreInstructions({ payer: sponsor, authority: user, mint, recipient: user, rawAmount: B(5_000_000), programId })),
    mintOther: mk_(buildMintMoreInstructions({ payer: sponsor, authority: user, mint, recipient, rawAmount: B(5_000_000), programId })),
    burn: mk_(buildBurnInstructions({ owner: user, mint, ownerAta: userAta, rawAmount: B(1_000_000), decimals: 6, programId })),
    revokeMint: mk_(buildRevokeInstructions({ authority: user, mint, kind: "mint", programId })),
    revokeFreeze: mk_(buildRevokeInstructions({ authority: user, mint, kind: "freeze", programId })),
    programId,
  };
}

test("/manage: every real builder output verifies (classic + Token-2022)", () => {
  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const t = manageTxs(programId);
    const base = { user: t.user, mint: t.mint, decimals: 6, tokenProgram: programId };
    verifyManageTx(t.update, { ...base, action: "update" });
    verifyManageTx(t.lock, { ...base, action: "lock" });
    verifyManageTx(t.mintSelf, { ...base, action: "mint", rawAmount: B(5_000_000) });
    verifyManageTx(t.mintOther, { ...base, action: "mint", rawAmount: B(5_000_000), recipient: t.recipient });
    verifyManageTx(t.burn, { ...base, action: "burn", rawAmount: B(1_000_000) });
    verifyManageTx(t.revokeMint, { ...base, action: "revokeMint" });
    verifyManageTx(t.revokeFreeze, { ...base, action: "revokeFreeze" });
    // without knowing the token program
    verifyManageTx(t.burn, { user: t.user, mint: t.mint, action: "burn", rawAmount: B(1_000_000) });
  }
  // update with no creators / collection / uses
  const t = manageTxs();
  const plain = mk(t.sponsor, buildUpdateMetadataInstructions({ metadata: metadataPda(t.mint), authority: t.user, data: { ...dataV2(), creators: null }, lock: false }));
  verifyManageTx(plain, { user: t.user, mint: t.mint, action: "update" });
});

test("/manage: rejects wrong action for the tx, wrong fee payer, unknown program", () => {
  const t = manageTxs();
  const actions: ManageActionName[] = ["update", "lock", "mint", "burn", "revokeMint", "revokeFreeze"];
  const byAction: Record<string, Transaction> = { update: t.update, lock: t.lock, mint: t.mintSelf, burn: t.burn, revokeMint: t.revokeMint, revokeFreeze: t.revokeFreeze };
  for (const built of actions) {
    for (const asked of actions) {
      if (built === asked) continue;
      assert.throws(() => verifyManageTx(byAction[built]!, { user: t.user, mint: t.mint, action: asked, rawAmount: B(10_000_000) }), TxVerifyError, `${built} tx must not pass as ${asked}`);
    }
  }
  const evil = new TransactionInstruction({ programId: kp(), keys: [], data: Buffer.from([1]) });
  blocked(() => verifyManageTx(mk(t.sponsor, [...budget(), evil]), { user: t.user, mint: t.mint, action: "update" }), /program/);
  blocked(() => verifyManageTx(mk(t.user, t.revokeMint.instructions), { user: t.user, mint: t.mint, action: "revokeMint" }), /fee/);
  blocked(() => verifyManageTx(mk(t.sponsor, [...t.update.instructions, SystemProgram.transfer({ fromPubkey: t.user, toPubkey: kp(), lamports: 1 })]), { user: t.user, mint: t.mint, action: "update" }), /program/);
  blocked(() => verifyManageTx(mk(t.sponsor, [...t.burn.instructions, createTransferInstruction(t.userAta, kp(), t.user, 1)]), { user: t.user, mint: t.mint, action: "burn", rawAmount: B(1_000_000) }), /extra instructions/);
});

test("/manage burn: wrong mint, higher amount, wrong authority, transfer instead", () => {
  const t = manageTxs();
  const burn = (mint: PublicKey, amt: bigint, auth: PublicKey, dec = 6) =>
    mk(t.sponsor, [...budget(), createBurnCheckedInstruction(t.userAta, mint, auth, amt, dec, [], TOKEN_PROGRAM_ID)]);
  const ask = { user: t.user, mint: t.mint, action: "burn" as const, rawAmount: B(1_000_000), decimals: 6 };
  verifyManageTx(burn(t.mint, B(1_000_000), t.user), ask);
  verifyManageTx(burn(t.mint, B(999_999), t.user), ask);
  blocked(() => verifyManageTx(burn(kp(), B(1_000_000), t.user), ask), /different token/);
  blocked(() => verifyManageTx(burn(t.mint, B(1_000_001), t.user), ask), /more than/);
  blocked(() => verifyManageTx(burn(t.mint, B(1_000_000), kp()), ask), /not authorised/);
  blocked(() => verifyManageTx(burn(t.mint, B(1_000_000), t.user, 9), ask), /decimals/);
  blocked(() => verifyManageTx(mk(t.sponsor, [...budget(), createTransferInstruction(t.userAta, kp(), t.user, 1_000_000)]), ask), /Transfer/);
  blocked(() => verifyManageTx(mk(t.sponsor, [...budget(), createTransferCheckedInstruction(t.userAta, t.mint, kp(), t.user, 1_000_000, 6)]), ask), /TransferChecked/);
  blocked(() => verifyManageTx(mk(t.sponsor, [...budget(), createApproveInstruction(t.userAta, kp(), t.user, 1_000_000)]), ask), /Approve/);
  blocked(() => verifyManageTx(mk(t.sponsor, [...budget(), createCloseAccountInstruction(t.userAta, kp(), t.user)]), ask), /CloseAccount/);
  blocked(() => verifyManageTx(t.burn, { ...ask, rawAmount: undefined }), /cannot be checked/);
});

test("/manage revoke: SetAuthority must null the exact mint's authority", () => {
  const t = manageTxs();
  const attacker = kp();
  const sa = (mint: PublicKey, type: AuthorityType, next: PublicKey | null, auth = t.user) =>
    mk(t.sponsor, [...budget(), createSetAuthorityInstruction(mint, auth, type, next, [], TOKEN_PROGRAM_ID)]);
  verifyManageTx(sa(t.mint, AuthorityType.MintTokens, null), { user: t.user, mint: t.mint, action: "revokeMint" });
  verifyManageTx(sa(t.mint, AuthorityType.FreezeAccount, null), { user: t.user, mint: t.mint, action: "revokeFreeze" });
  blocked(() => verifyManageTx(sa(t.mint, AuthorityType.MintTokens, attacker), { user: t.user, mint: t.mint, action: "revokeMint" }), /instead of revoking/);
  blocked(() => verifyManageTx(sa(t.mint, AuthorityType.FreezeAccount, attacker), { user: t.user, mint: t.mint, action: "revokeFreeze" }), /instead of revoking/);
  blocked(() => verifyManageTx(sa(t.mint, AuthorityType.FreezeAccount, null), { user: t.user, mint: t.mint, action: "revokeMint" }), /different authority/);
  blocked(() => verifyManageTx(sa(kp(), AuthorityType.MintTokens, null), { user: t.user, mint: t.mint, action: "revokeMint" }), /different token/);
  blocked(() => verifyManageTx(sa(t.mint, AuthorityType.MintTokens, null, kp()), { user: t.user, mint: t.mint, action: "revokeMint" }), /different token/);
  blocked(() => verifyManageTx(sa(t.mint, AuthorityType.AccountOwner, attacker), { user: t.user, mint: t.mint, action: "revokeMint" }), /instead of revoking/);
});

test("/manage mint: wrong recipient account, higher amount, other mint", () => {
  const t = manageTxs();
  const attackerAta = kp();
  const ask = { user: t.user, mint: t.mint, action: "mint" as const, rawAmount: B(5_000_000) };
  blocked(() => verifyManageTx(t.mintSelf, { ...ask, rawAmount: B(4_999_999) }), /more than/);
  blocked(() => verifyManageTx(t.mintSelf, { ...ask, recipient: t.recipient }), /wallet/);
  blocked(() => verifyManageTx(t.mintOther, ask), /wallet/);
  blocked(() => verifyManageTx(t.mintSelf, { ...ask, mint: kp() }), /different token/);
  const stolen = mk(t.sponsor, [
    ...budget(),
    createAssociatedTokenAccountIdempotentInstruction(t.sponsor, t.userAta, t.user, t.mint, TOKEN_PROGRAM_ID),
    createMintToInstruction(t.mint, attackerAta, t.user, B(5_000_000), [], TOKEN_PROGRAM_ID),
  ]);
  blocked(() => verifyManageTx(stolen, ask), /different account/);
  // sponsor must be the ATA payer, never the user
  const userPays = mk(t.sponsor, [
    ...budget(),
    createAssociatedTokenAccountIdempotentInstruction(t.user, t.userAta, t.user, t.mint, TOKEN_PROGRAM_ID),
    createMintToInstruction(t.mint, t.userAta, t.user, B(5_000_000), [], TOKEN_PROGRAM_ID),
  ]);
  blocked(() => verifyManageTx(userPays, ask), /pay for a token account/);
});

test("/manage update/lock: metadata authority handover and wrong accounts are blocked", () => {
  const t = manageTxs();
  const attacker = kp();
  const upd = (data: Buffer, meta = metadataPda(t.mint), auth = t.user) =>
    mk(t.sponsor, [...budget(), new TransactionInstruction({ programId: METADATA_PROGRAM_ID, keys: [{ pubkey: meta, isSigner: false, isWritable: true }, { pubkey: auth, isSigner: true, isWritable: false }], data })]);
  // [15, data None, newUpdateAuthority Some(attacker), primarySale None, isMutable None]
  const handover = Buffer.concat([Buffer.from([15, 0, 1]), attacker.toBuffer(), Buffer.from([0, 0])]);
  blocked(() => verifyManageTx(upd(handover), { user: t.user, mint: t.mint, action: "lock" }), /hands control/);
  blocked(() => verifyManageTx(upd(handover), { user: t.user, mint: t.mint, action: "update" }), /hands control/);
  const lockData = Buffer.from([15, 0, 0, 0, 1, 0]);
  verifyManageTx(upd(lockData), { user: t.user, mint: t.mint, action: "lock" });
  blocked(() => verifyManageTx(upd(lockData, metadataPda(kp())), { user: t.user, mint: t.mint, action: "lock" }), /different token/);
  blocked(() => verifyManageTx(upd(lockData, metadataPda(t.mint), attacker), { user: t.user, mint: t.mint, action: "lock" }), /not authorised/);
  blocked(() => verifyManageTx(upd(Buffer.from([15, 0, 0, 0, 1, 0, 9]) ), { user: t.user, mint: t.mint, action: "lock" }), /does not recognise/);
  // a lock request must not be an edit, and an edit must not lock
  blocked(() => verifyManageTx(t.lock, { user: t.user, mint: t.mint, action: "update" }), /plain name/);
  blocked(() => verifyManageTx(t.update, { user: t.user, mint: t.mint, action: "lock" }), /plain metadata lock/);
});

/* ------------------------------- /pool ------------------------------- */

async function poolTx(quote: "SOL" | "USDC", lock: boolean, baseProgram = TOKEN_PROGRAM_ID, quoteRaw = quote === "SOL" ? B(1e9) : B(100e6)) {
  const owner = kp();
  const baseMint = kp();
  const positionNftKeypair = Keypair.generate();
  const r = await assembleDammV2PoolTx({
    conn: new Connection("http://127.0.0.1:1"),
    owner,
    baseMint,
    quote,
    baseRaw: B("100000000000000"),
    quoteRaw,
    feeBps: 100,
    lockLiquidity: lock,
    baseProgram,
    quoteProgram: TOKEN_PROGRAM_ID,
    baseDecimals: 6,
    positionNftKeypair,
  });
  r.transaction.recentBlockhash = "11111111111111111111111111111111";
  r.transaction.partialSign(positionNftKeypair);
  const tx = Transaction.from(r.transaction.serialize({ requireAllSignatures: false, verifySignatures: false }));
  return { owner, baseMint, tx, quoteRaw };
}

test("/pool: every real builder variant verifies", async () => {
  for (const [quote, lock, prog] of [
    ["SOL", false, TOKEN_PROGRAM_ID],
    ["SOL", true, TOKEN_PROGRAM_ID],
    ["USDC", true, TOKEN_PROGRAM_ID],
    ["USDC", false, TOKEN_PROGRAM_ID],
    ["SOL", true, TOKEN_2022_PROGRAM_ID],
    ["USDC", false, TOKEN_2022_PROGRAM_ID],
  ] as const) {
    for (let i = 0; i < 3; i++) {
      const p = await poolTx(quote, lock, prog);
      verifyPoolTx(p.tx, { user: p.owner, baseMint: p.baseMint, quote, quoteRaw: p.quoteRaw, lockLiquidity: lock });
    }
  }
});

test("/pool: rejects wrong fee payer, unknown program, excessive or misdirected SOL", async () => {
  const p = await poolTx("SOL", false); // smaller tx, so the extra malicious ixs still fit in 1232 bytes
  const ask = { user: p.owner, baseMint: p.baseMint, quote: "SOL" as const, quoteRaw: p.quoteRaw, lockLiquidity: false };
  const ixs = p.tx.instructions;
  const wsol = getAssociatedTokenAddressSync(new PublicKey("So11111111111111111111111111111111111111112"), p.owner, true, TOKEN_PROGRAM_ID);
  const attacker = kp();

  blocked(() => verifyPoolTx(mk(attacker, ixs), ask), /fee payer/);
  blocked(() => verifyPoolTx(p.tx, { ...ask, user: kp() }), /fee payer/);
  blocked(() => verifyPoolTx(mk(p.owner, [...ixs, new TransactionInstruction({ programId: kp(), keys: [], data: Buffer.from([1]) })]), ask), /program/);
  // excessive SOL to the wrapped-SOL account
  blocked(() => verifyPoolTx(mk(p.owner, [...ixs, SystemProgram.transfer({ fromPubkey: p.owner, toPubkey: wsol, lamports: 50_000_000 })]), ask), /more SOL/);
  // user asked for less than the tx moves
  blocked(() => verifyPoolTx(p.tx, { ...ask, quoteRaw: B(1e9) - B(20_000_000) }), /more SOL/);
  // drain to the attacker (any amount)
  blocked(() => verifyPoolTx(mk(p.owner, [...ixs, SystemProgram.transfer({ fromPubkey: p.owner, toPubkey: attacker, lamports: 1 })]), ask), /not your own wrapped-SOL/);
  blocked(() => verifyPoolTx(mk(p.owner, [...ixs, SystemProgram.createAccount({ fromPubkey: p.owner, newAccountPubkey: kp(), lamports: 1, space: 0, programId: SystemProgram.programId })]), ask), /system "Create"/);
  blocked(() => verifyPoolTx(mk(p.owner, [...ixs, SystemProgram.assign({ accountPubkey: p.owner, programId: attacker })]), ask), /system "Assign"/);
  // USDC pool must not move any SOL
  const u = await poolTx("USDC", false);
  blocked(() => verifyPoolTx(mk(u.owner, [...u.tx.instructions, SystemProgram.transfer({ fromPubkey: u.owner, toPubkey: getAssociatedTokenAddressSync(new PublicKey("So11111111111111111111111111111111111111112"), u.owner, true), lamports: 1 })]), { user: u.owner, baseMint: u.baseMint, quote: "USDC", quoteRaw: u.quoteRaw }), /more SOL/);
  // priority fee drain
  const hot = mk(p.owner, [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000 }), ...ixs.slice(2)]);
  blocked(() => verifyPoolTx(hot, ask), /priority fee/);
});

test("/pool: rejects token theft, approvals, authority changes, wrong pool/liquidity settings", async () => {
  const p = await poolTx("SOL", false);
  const ask = { user: p.owner, baseMint: p.baseMint, quote: "SOL" as const, quoteRaw: p.quoteRaw, lockLiquidity: false };
  const ixs = p.tx.instructions;
  const ata = getAssociatedTokenAddressSync(p.baseMint, p.owner, true, TOKEN_PROGRAM_ID);
  const attacker = kp();
  const add = (ix: TransactionInstruction) => verifyPoolTx(mk(p.owner, [...ixs, ix]), ask);
  blocked(() => add(createTransferInstruction(ata, kp(), p.owner, 1)), /Transfer/);
  blocked(() => add(createTransferCheckedInstruction(ata, p.baseMint, kp(), p.owner, 1, 6)), /TransferChecked/);
  blocked(() => add(createApproveInstruction(ata, attacker, p.owner, 1)), /Approve/);
  blocked(() => add(createApproveCheckedInstruction(ata, p.baseMint, attacker, p.owner, 1, 6)), /ApproveChecked/);
  blocked(() => add(createSetAuthorityInstruction(ata, p.owner, AuthorityType.AccountOwner, attacker)), /SetAuthority/);
  blocked(() => add(createCloseAccountInstruction(ata, attacker, p.owner)), /not your own wrapped-SOL/);
  blocked(() => add(createBurnCheckedInstruction(ata, p.baseMint, p.owner, B(1), 6)), /BurnChecked/);
  // wrong lock setting / wrong tokens
  blocked(() => verifyPoolTx(p.tx, { ...ask, lockLiquidity: true }), /lock/);
  blocked(() => verifyPoolTx(p.tx, { ...ask, baseMint: kp() }), /./);
  blocked(() => verifyPoolTx(p.tx, { ...ask, quote: "USDC" }), /./);
  // pool whose creator / payer / token accounts are not the user's
  const init = ixs.findIndex((ix) => ix.programId.equals(DAMM_V2_PROGRAM));
  const mutate = (idx: number) => {
    const copy = ixs.map((ix, i) =>
      i !== init ? ix : new TransactionInstruction({ programId: ix.programId, data: ix.data, keys: ix.keys.map((k, j) => (j === idx ? { ...k, pubkey: attacker } : k)) }),
    );
    return mk(p.owner, copy);
  };
  blocked(() => verifyPoolTx(mutate(0), ask), /belong to your wallet/);
  blocked(() => verifyPoolTx(mutate(3), ask), /belong to your wallet/);
  blocked(() => verifyPoolTx(mutate(11), ask), /not your own/);
  blocked(() => verifyPoolTx(mutate(12), ask), /not your own/);
  blocked(() => verifyPoolTx(mutate(7), ask), /different tokens/);
  // unknown pool instruction
  const other = ixs.map((ix, i) => (i !== init ? ix : new TransactionInstruction({ programId: ix.programId, keys: ix.keys, data: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) })));
  blocked(() => verifyPoolTx(mk(p.owner, other), ask), /never uses/);
});

test("/create: $1 Flat launch fee must be present exactly once, from the creator, to the treasury, ~$1", () => {
  const { sponsor, user, mint, ixs } = createTx();
  const noFee = ixs.filter((ix) => !(ix.programId.equals(SystemProgram.programId) && ix.data[0] === 2));
  assert.equal(noFee.length, ixs.length - 1);
  // unpaid (no fee transfer) is rejected client-side too
  blocked(() => verifyCreateTx(mk(sponsor, noFee), { user, mint }), /missing the \$1 Flat launch fee/);
  // charged twice
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, buildFlatLaunchFeeInstruction(user, FEE)]), { user, mint }), /more than once/);
  // fee redirected to an attacker
  blocked(() => verifyCreateTx(mk(sponsor, [...noFee, SystemProgram.transfer({ fromPubkey: user, toPubkey: kp(), lamports: FEE })]), { user, mint }), /unexpected address/);
  // fee pulled from someone else (e.g. the sponsor) — not the creator's fee
  blocked(() => verifyCreateTx(mk(sponsor, [...noFee, SystemProgram.transfer({ fromPubkey: sponsor, toPubkey: treasury, lamports: FEE })]), { user, mint }), /other than your wallet/);
  // absurd fee
  blocked(() => verifyCreateTx(mk(sponsor, [...noFee, buildFlatLaunchFeeInstruction(user, FLAT_LAUNCH_FEE_MAX_LAMPORTS + 1)]), { user, mint }), /far higher/);
  // dust "fee"
  blocked(() => verifyCreateTx(mk(sponsor, [...noFee, SystemProgram.transfer({ fromPubkey: user, toPubkey: treasury, lamports: 1 })]), { user, mint }), /invalid/);
  // server-declared amount mismatch
  blocked(() => verifyCreateTx(mk(sponsor, ixs), { user, mint, feeLamports: FEE + 1 }), /differs from the amount/);
  // more than double the quote shown to the user
  blocked(() => verifyCreateTx(mk(sponsor, ixs), { user, mint, quotedFeeLamports: Math.floor(FEE / 3) }), /more than double/);
  // happy path with matching declared amount and quote (+ moderate drift)
  verifyCreateTx(mk(sponsor, ixs), { user, mint, feeLamports: FEE, quotedFeeLamports: Math.floor(FEE / 1.5) });
  // extra drain on top of the legit fee
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, SystemProgram.transfer({ fromPubkey: user, toPubkey: treasury, lamports: FEE })]), { user, mint }), /more than once/);
  blocked(() => verifyCreateTx(mk(sponsor, [...ixs, SystemProgram.transfer({ fromPubkey: user, toPubkey: kp(), lamports: FEE })]), { user, mint }), /unexpected address/);
});

test("/create (Solana v1 / SIMD-0385): verifies valid v1 Flat launch tx with $1 fee and blocks tampered variants", () => {
  const { sponsor, user, mint, ixs, r } = createTx();
  const v1Ixs = ixs.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId));
  const v1Config = {
    computeUnitLimit: 200_000,
    priorityFeeLamports: 10_000,
    loadedAccountsDataSizeLimit: 4 * 1024 * 1024,
  };
  const BH = "11111111111111111111111111111111";
  const builtV1 = buildV1Transaction({
    feePayer: sponsor,
    recentBlockhash: BH,
    instructions: v1Ixs,
    config: v1Config,
    signers: [],
    requireAllSignatures: false,
  });

  // Happy paths: raw bytes, base64 string, and explicit verifyCreateV1Tx
  const expect = {
    user,
    mint,
    decimals: 6,
    rawSupply: r.ok ? r.rawAmount : undefined,
    revokeMint: false,
    revokeFreeze: true,
    lockMetadata: false,
    feeLamports: FEE,
    quotedFeeLamports: FEE,
  };
  verifyCreateTx(builtV1.raw, expect);
  verifyCreateTx(builtV1.base64, expect);
  verifyCreateV1Tx(builtV1.raw, expect);

  // Missing $1 fee
  const noFeeIxs = v1Ixs.filter((ix) => !(ix.programId.equals(SystemProgram.programId) && ix.data[0] === 2));
  const noFeeV1 = buildV1Transaction({
    feePayer: sponsor,
    recentBlockhash: BH,
    instructions: noFeeIxs,
    config: v1Config,
    signers: [],
    requireAllSignatures: false,
  });
  blocked(() => verifyCreateTx(noFeeV1.raw, { user, mint }), /missing the \$1 Flat launch fee/);

  // Fee redirected to attacker
  const badRecipientV1 = buildV1Transaction({
    feePayer: sponsor,
    recentBlockhash: BH,
    instructions: [...noFeeIxs, SystemProgram.transfer({ fromPubkey: user, toPubkey: kp(), lamports: FEE })],
    config: v1Config,
    signers: [],
    requireAllSignatures: false,
  });
  blocked(() => verifyCreateTx(badRecipientV1.raw, { user, mint }), /unexpected address/);

  // User as fee payer instead of sponsor
  const userPayerV1 = buildV1Transaction({
    feePayer: user,
    recentBlockhash: BH,
    instructions: v1Ixs,
    config: v1Config,
    signers: [],
    requireAllSignatures: false,
  });
  blocked(() => verifyCreateTx(userPayerV1.raw, { user, mint }), /free sponsor/);

  // Excessive compute unit limit in v1 config
  const hugeCuV1 = buildV1Transaction({
    feePayer: sponsor,
    recentBlockhash: BH,
    instructions: v1Ixs,
    config: { ...v1Config, computeUnitLimit: 2_000_000 },
    signers: [],
    requireAllSignatures: false,
  });
  blocked(() => verifyCreateTx(hugeCuV1.raw, { user, mint }), /too much compute/);

  // Unknown program injected
  const badProgV1 = buildV1Transaction({
    feePayer: sponsor,
    recentBlockhash: BH,
    instructions: [
      ...v1Ixs,
      new TransactionInstruction({ programId: kp(), keys: [], data: Buffer.from([1]) }),
    ],
    config: v1Config,
    signers: [],
    requireAllSignatures: false,
  });
  blocked(() => verifyCreateTx(badProgV1.raw, { user, mint }), /never uses/);
});
