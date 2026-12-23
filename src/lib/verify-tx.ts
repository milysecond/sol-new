/**
 * Client-side verification of server-built transactions, run right before a
 * passkey wallet signs (audit H-3). Each flow is checked against a strict
 * instruction whitelist built from what the server actually emits:
 *
 *   /create  dev-sponsored: create mint, metadata, user ATA, mint supply, plus exactly
 *           one $1 Flat launch fee transfer (creator -> sol.new launch-fee treasury)
 *   /manage  dev-sponsored: update / lock / mint / revoke / burn
 *   /pool    user-paid:     Meteora DAMM v2 customizable pool
 *
 * Pure (web3.js + spl-token only, no Node APIs) so it runs in the browser,
 * the Worker and the unit tests. Every failure throws TxVerifyError with a
 * plain-English "Blocked unsafe transaction: ..." message; callers must not
 * sign or send after that.
 */
import { PublicKey, SystemInstruction, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { FLAT_LAUNCH_FEE_MAX_LAMPORTS, FLAT_LAUNCH_FEE_MIN_LAMPORTS, FLAT_LAUNCH_FEE_RECIPIENT } from "@/lib/flat-launch-fee";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { isV1TransactionBytes, parseV1Transaction, v1ParsedToInstructions } from "@/lib/solana-v1-tx";

export const COMPUTE_BUDGET_PROGRAM_ID = new PublicKey("ComputeBudget111111111111111111111111111111");
export const METADATA_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
/** Meteora DAMM v2 (cp-amm) mainnet program. */
export const DAMM_V2_PROGRAM = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
export const WSOL_MINT_ADDRESS = new PublicKey("So11111111111111111111111111111111111111112");
export const USDC_MINT_ADDRESS = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

/**
 * /pool: slack on top of the user's requested SOL deposit for top-level
 * SystemProgram transfers. The real tx moves exactly the SOL deposit (pool
 * rent is paid inside the DAMM CPI, not by a top-level transfer).
 */
export const MAX_POOL_RENT_BUFFER_LAMPORTS = BigInt(10_000_000);
/** Highest priority fee (lamports) a user-paid tx may carry. Real pool tx: ~12,500. */
export const MAX_USER_PRIORITY_FEE_LAMPORTS = BigInt(2_000_000);

const MAX_CU_LIMIT = 1_400_000;
const MINT_ACCOUNT_SIZE = 82;
const DAMM_INITIALIZE_CUSTOMIZABLE_POOL = "14a1f118bdddb402";
const DAMM_PERMANENT_LOCK_POSITION = "a5b07d06e7abbad5";

export class TxVerifyError extends Error {
  constructor(reason: string) {
    super(`Blocked unsafe transaction: ${reason}`);
    this.name = "TxVerifyError";
  }
}

function bad(reason: string): never {
  throw new TxVerifyError(reason);
}

type Key = PublicKey | string;
const pk = (k: Key): PublicKey => (typeof k === "string" ? new PublicKey(k) : k);
const hex = (d: Uint8Array) => Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
const dv = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const u64 = (d: Uint8Array, o: number) => dv(d).getBigUint64(o, true);
const isToken = (p: PublicKey) => p.equals(TOKEN_PROGRAM_ID) || p.equals(TOKEN_2022_PROGRAM_ID);

function ataFor(mint: PublicKey, owner: PublicKey, tokenProgram: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
}

/** The user's ATA for `mint` under either token program. */
function isUserAta(account: PublicKey, user: PublicKey, mint: PublicKey): boolean {
  return account.equals(ataFor(mint, user, TOKEN_PROGRAM_ID)) || account.equals(ataFor(mint, user, TOKEN_2022_PROGRAM_ID));
}

function metadataPdaFor(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([new TextEncoder().encode("metadata"), METADATA_PROGRAM_ID.toBytes(), mint.toBytes()], METADATA_PROGRAM_ID)[0];
}

const TOKEN_IX_NAMES: Record<number, string> = {
  3: "token Transfer",
  4: "token Approve",
  8: "token Burn",
  9: "token CloseAccount",
  12: "token TransferChecked",
  13: "token ApproveChecked",
  6: "token SetAuthority",
  7: "token MintTo",
  14: "token MintToChecked",
  15: "token BurnChecked",
};

function tokenIxName(d: Uint8Array): string {
  return TOKEN_IX_NAMES[d[0] ?? -1] ?? `token instruction #${d[0]}`;
}

/** Compute-budget ixs: only SetComputeUnitLimit / SetComputeUnitPrice, once each. Returns the max priority fee (lamports). */
function checkComputeBudget(ixs: TransactionInstruction[]): bigint {
  let limit: number | null = null;
  let price: bigint | null = null;
  for (const ix of ixs) {
    const d = ix.data;
    if (d[0] === 2 && d.length === 5 && limit === null) limit = dv(d).getUint32(1, true);
    else if (d[0] === 3 && d.length === 9 && price === null) price = u64(d, 1);
    else bad("it has an unexpected compute-budget instruction.");
  }
  if (limit !== null && limit > MAX_CU_LIMIT) bad("it asks for too much compute.");
  const units = BigInt(limit ?? MAX_CU_LIMIT);
  return price === null ? BigInt(0) : (units * price + BigInt(999_999)) / BigInt(1_000_000);
}

/** Split into compute-budget ixs and the rest; reject any program outside `allowed`. */
function splitAndCheckPrograms(tx: Transaction, allowed: PublicKey[], flow: string): { budget: TransactionInstruction[]; rest: TransactionInstruction[] } {
  const budget: TransactionInstruction[] = [];
  const rest: TransactionInstruction[] = [];
  if (tx.instructions.length === 0) bad("it has no instructions.");
  for (const ix of tx.instructions) {
    if (!allowed.some((a) => a.equals(ix.programId))) {
      bad(`it calls a program that ${flow} never uses (${ix.programId.toBase58().slice(0, 4)}…${ix.programId.toBase58().slice(-4)}).`);
    }
    (ix.programId.equals(COMPUTE_BUDGET_PROGRAM_ID) ? budget : rest).push(ix);
  }
  return { budget, rest };
}

function requireSponsored(tx: Transaction, user: PublicKey): PublicKey {
  const fp = tx.feePayer;
  if (!fp) bad("it has no fee payer.");
  if (fp.equals(user)) bad("it would charge the network fee to your wallet instead of the free sponsor.");
  return fp;
}

/**
 * ATA program create / create-idempotent: `payer` must fund it (the sponsor, or
 * the user themselves on /pool) and the ATA address must be the derived one.
 */
function checkAta(ix: TransactionInstruction, payer: PublicKey, user: PublicKey, wantMint: PublicKey, wantWallet: PublicKey, userPays = false) {
  const d = ix.data;
  if (!(d.length === 0 || (d.length === 1 && (d[0] === 0 || d[0] === 1)))) bad("it has an unexpected account-creation instruction.");
  const [p, ata, wallet, mint, , tokenProgram] = ix.keys.map((k) => k.pubkey);
  if (ix.keys.length < 6 || !p || !ata || !wallet || !mint || !tokenProgram) return bad("it has a malformed account-creation instruction.");
  if (!p.equals(payer) || (!userPays && p.equals(user))) bad("it makes your wallet pay for a token account.");
  if (!mint.equals(wantMint)) bad("it creates a token account for a different token.");
  if (!wallet.equals(wantWallet)) bad("it creates a token account for the wrong wallet.");
  if (!isToken(tokenProgram)) bad("it creates a token account under an unknown token program.");
  if (!ata.equals(ataFor(mint, wallet, tokenProgram))) bad("it has a token-account address that does not match its owner.");
  return { ata, tokenProgram };
}

/* ------------------------------------------------------------------ */
/* Metaplex data parsing                                               */
/* ------------------------------------------------------------------ */

class Reader {
  o = 0;
  constructor(private b: Uint8Array) {}
  u8() {
    if (this.o + 1 > this.b.length) throw new Error("short");
    return this.b[this.o++]!;
  }
  skip(n: number) {
    if (this.o + n > this.b.length) throw new Error("short");
    this.o += n;
  }
  u32() {
    if (this.o + 4 > this.b.length) throw new Error("short");
    const v = dv(this.b).getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  str() {
    this.skip(this.u32());
  }
  done() {
    return this.o === this.b.length;
  }
}

/** UpdateMetadataAccountV2 (disc 15): returns which optional fields are set. */
function parseUpdateV2(data: Uint8Array): { hasData: boolean; newUpdateAuthority: boolean; primarySale: boolean; isMutable: boolean | null } {
  const r = new Reader(data);
  try {
    if (r.u8() !== 15) throw new Error("disc");
    const hasData = r.u8() === 1;
    if (hasData) {
      r.str();
      r.str();
      r.str();
      r.skip(2);
      if (r.u8() === 1) r.skip(r.u32() * 34); // creators
      if (r.u8() === 1) r.skip(33); // collection
      if (r.u8() === 1) r.skip(17); // uses
    }
    const newUpdateAuthority = r.u8() === 1;
    if (newUpdateAuthority) r.skip(32);
    const primarySale = r.u8() === 1;
    if (primarySale) r.skip(1);
    let isMutable: boolean | null = null;
    if (r.u8() === 1) isMutable = r.u8() === 1;
    if (!r.done()) throw new Error("trailing");
    return { hasData, newUpdateAuthority, primarySale, isMutable };
  } catch {
    bad("it has a metadata update this page does not recognise.");
  }
}

/** CreateMetadataAccountV3 (disc 33) as built by /create: no creators, no royalties, no collection. Returns isMutable. */
function parseCreateV3(data: Uint8Array): boolean {
  const r = new Reader(data);
  try {
    if (r.u8() !== 33) throw new Error("disc");
    r.str();
    r.str();
    r.str();
    const rest = data.subarray(r.o);
    // seller fee (2) | creators None | collection None | uses None | isMutable | collection_details None
    if (rest.length !== 7 || rest[0] !== 0 || rest[1] !== 0 || rest[2] !== 0 || rest[3] !== 0 || rest[4] !== 0 || rest[6] !== 0 || rest[5]! > 1) throw new Error("shape");
    return rest[5] === 1;
  } catch {
    bad("it has token metadata with royalties, creators or other terms this page never sets.");
  }
}

/* ------------------------------------------------------------------ */
/* /create                                                             */
/* ------------------------------------------------------------------ */

export type CreateExpect = {
  user: Key;
  /** Mint address returned by /api/create/build. */
  mint: Key;
  decimals?: number;
  /** Supply × 10^decimals the user asked for. */
  rawSupply?: bigint;
  revokeMint?: boolean;
  revokeFreeze?: boolean;
  lockMetadata?: boolean;
  /**
   * Exact $1 Flat launch fee (lamports) the server says it put in the tx.
   * When given, the fee transfer must match it exactly.
   */
  feeLamports?: number;
  /** Live fee quote (lamports) shown to the user; the fee may be at most 2x this (price drift). */
  quotedFeeLamports?: number | null;
  /**
   * Self-funded fallback (sponsored launches paused): YOUR wallet is fee payer
   * and pays the mint / metadata / token-account rent itself, plus the $1 fee.
   */
  selfFunded?: boolean;
};

/** Fee payer for a Flat create: your own wallet when self-funded, otherwise a sponsor that is not you. */
function createFeePayer(fp: PublicKey | undefined, user: PublicKey, selfFunded: boolean): PublicKey {
  if (!fp) bad("it has no fee payer.");
  if (selfFunded) {
    if (!fp.equals(user)) bad("the fee payer is not your wallet.");
    return fp;
  }
  if (fp.equals(user)) bad("it would charge the network fee to your wallet instead of the free sponsor.");
  return fp;
}

function verifyCreateInstructions(
  sponsor: PublicKey,
  rest: TransactionInstruction[],
  expect: CreateExpect,
): void {
  const selfFunded = expect.selfFunded === true;
  const user = pk(expect.user);
  const mint = pk(expect.mint);
  const seen = { create: 0, init: 0, meta: 0, ata: 0, mintTo: 0, setAuth: 0, fee: 0 };
  const ata = ataFor(mint, user, TOKEN_PROGRAM_ID);
  let mutable: boolean | null = null;
  let freezeNull: boolean | null = null;

  for (const ix of rest) {
    const d = ix.data;
    const k = ix.keys.map((x) => x.pubkey);
    if (ix.programId.equals(SystemProgram.programId)) {
      let t: string;
      try {
        t = SystemInstruction.decodeInstructionType(ix);
      } catch {
        bad("it has an unrecognised system instruction.");
      }
      if (t === "Transfer") {
        // $1 Flat launch fee: the ONLY SOL the creator pays, and only to the sol.new treasury.
        const tr = SystemInstruction.decodeTransfer(ix);
        if (!tr.fromPubkey.equals(user)) bad("it moves SOL out of an account other than your wallet.");
        if (!tr.toPubkey.equals(new PublicKey(FLAT_LAUNCH_FEE_RECIPIENT))) bad("the $1 Flat launch fee would go to an unexpected address.");
        const lamports = Number(tr.lamports);
        if (!Number.isSafeInteger(lamports) || lamports < FLAT_LAUNCH_FEE_MIN_LAMPORTS) bad("the $1 Flat launch fee amount is invalid.");
        if (lamports > FLAT_LAUNCH_FEE_MAX_LAMPORTS) bad("the Flat launch fee is far higher than $1.");
        if (expect.feeLamports !== undefined && lamports !== expect.feeLamports) bad("the Flat launch fee differs from the amount the server quoted.");
        if (typeof expect.quotedFeeLamports === "number" && expect.quotedFeeLamports > 0 && lamports > expect.quotedFeeLamports * 2) {
          bad("the Flat launch fee is more than double the $1 quote shown to you.");
        }
        seen.fee++;
        continue;
      }
      if (t !== "Create") bad(`it has a system "${t}" instruction that token creation never uses.`);
      const c = SystemInstruction.decodeCreateAccount(ix);
      if (!selfFunded && c.fromPubkey.equals(user)) bad("it would take SOL from your wallet.");
      if (!c.fromPubkey.equals(sponsor)) bad("it is funded by an unexpected account.");
      if (!c.newAccountPubkey.equals(mint)) bad("it creates an account other than the new token mint.");
      if (!c.programId.equals(TOKEN_PROGRAM_ID) || c.space !== MINT_ACCOUNT_SIZE) bad("it creates an account that is not a plain token mint.");
      seen.create++;
    } else if (ix.programId.equals(TOKEN_PROGRAM_ID)) {
      if (d[0] === 20) {
        // InitializeMint2: decimals, mint authority, optional freeze authority
        if (k.length !== 1 || !k[0]!.equals(mint)) bad("it initialises an account other than the new token mint.");
        if (d.length !== 67 && d.length !== 35) bad("it has a malformed mint setup.");
        if (expect.decimals !== undefined && d[1] !== expect.decimals) bad("the token decimals differ from what you chose.");
        if (!new PublicKey(d.subarray(2, 34)).equals(user)) bad("the new token's mint authority is not your wallet.");
        const hasFreeze = d[34] === 1;
        if (hasFreeze && !new PublicKey(d.subarray(35, 67)).equals(user)) bad("the new token's freeze authority is not your wallet.");
        freezeNull = !hasFreeze;
        seen.init++;
      } else if (d[0] === 7) {
        // MintTo
        if (d.length !== 9 || k.length < 3) bad("it has a malformed mint instruction.");
        if (!k[0]!.equals(mint) || !k[1]!.equals(ata) || !k[2]!.equals(user)) bad("it mints the supply somewhere other than your own token account.");
        if (expect.rawSupply !== undefined && u64(d, 1) !== expect.rawSupply) bad("the minted supply differs from what you chose.");
        seen.mintTo++;
      } else if (d[0] === 6) {
        // SetAuthority: only "revoke mint authority" on the new mint
        if (d.length !== 3 || d[1] !== 0 || d[2] !== 0) bad("it reassigns a token authority instead of revoking it.");
        if (!k[0]!.equals(mint) || !k[1]!.equals(user)) bad("it changes the authority of a different token.");
        seen.setAuth++;
      } else bad(`it contains a ${tokenIxName(d)} instruction that token creation never uses.`);
    } else if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      const r = checkAta(ix, sponsor, user, mint, user, selfFunded);
      if (!r.tokenProgram.equals(TOKEN_PROGRAM_ID)) bad("it creates a token account under a different token program.");
      seen.ata++;
    } else if (ix.programId.equals(METADATA_PROGRAM_ID)) {
      if (d[0] !== 33) bad("it has a metadata instruction that token creation never uses.");
      if (k.length < 5 || !k[0]!.equals(metadataPdaFor(mint)) || !k[1]!.equals(mint)) bad("it writes metadata for a different token.");
      if (!k[2]!.equals(user) || !k[4]!.equals(user)) bad("the token's metadata authority is not your wallet.");
      if (!k[3]!.equals(sponsor)) bad("it makes an unexpected account pay for metadata.");
      mutable = parseCreateV3(d);
      seen.meta++;
    }
  }

  if (seen.fee !== 1) bad(seen.fee === 0 ? "it is missing the $1 Flat launch fee." : "it charges the Flat launch fee more than once.");
  if (seen.create !== 1 || seen.init !== 1 || seen.meta !== 1 || seen.ata !== 1 || seen.mintTo !== 1 || seen.setAuth > 1) {
    bad("it does not have the exact steps of a token creation.");
  }
  if (expect.revokeMint !== undefined && (seen.setAuth === 1) !== expect.revokeMint) bad("the mint-authority setting differs from what you chose.");
  if (expect.revokeFreeze !== undefined && freezeNull !== expect.revokeFreeze) bad("the freeze-authority setting differs from what you chose.");
  if (expect.lockMetadata !== undefined && mutable === expect.lockMetadata) bad("the metadata lock setting differs from what you chose.");
}

/** Verify a Solana v1 (SIMD-0385) Flat token creation transaction before signing. */
export function verifyCreateV1Tx(rawOrBase64: Uint8Array | string, expect: CreateExpect): void {
  const raw =
    typeof rawOrBase64 === "string"
      ? Uint8Array.from(Buffer.from(rawOrBase64, "base64"))
      : rawOrBase64;
  let parsed;
  try {
    parsed = parseV1Transaction(raw);
  } catch {
    bad("it is not a valid Solana v1 transaction.");
  }
  const user = pk(expect.user);
  const feePayerStr = parsed.accountKeys[0];
  if (!feePayerStr) bad("it has no fee payer.");
  const sponsor = createFeePayer(new PublicKey(feePayerStr), user, expect.selfFunded === true);
  if (parsed.config.computeUnitLimit !== undefined && parsed.config.computeUnitLimit > MAX_CU_LIMIT) {
    bad("it asks for too much compute.");
  }
  const ixs = v1ParsedToInstructions(parsed);
  if (ixs.length === 0) bad("it has no instructions.");
  const allowed = [SystemProgram.programId, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, METADATA_PROGRAM_ID];
  for (const ix of ixs) {
    if (!allowed.some((a) => a.equals(ix.programId))) {
      bad(`it calls a program that token creation never uses (${ix.programId.toBase58().slice(0, 4)}…${ix.programId.toBase58().slice(-4)}).`);
    }
  }
  if (expect.selfFunded === true) {
    const mint = pk(expect.mint);
    const signers = parsed.accountKeys.slice(0, parsed.numRequiredSignatures);
    if (signers.length !== 2 || signers[0] !== user.toBase58() || !signers.includes(mint.toBase58())) {
      bad("it needs signatures from accounts other than your wallet and the new token.");
    }
  }
  verifyCreateInstructions(sponsor, ixs, expect);
}

export function verifyCreateTx(tx: Transaction | Uint8Array | string, expect: CreateExpect): void {
  if (typeof tx === "string" || tx instanceof Uint8Array) {
    const raw = typeof tx === "string" ? Uint8Array.from(Buffer.from(tx, "base64")) : tx;
    if (isV1TransactionBytes(raw)) {
      return verifyCreateV1Tx(raw, expect);
    }
    tx = Transaction.from(raw);
  }
  const user = pk(expect.user);
  const sponsor = createFeePayer(tx.feePayer, user, expect.selfFunded === true);
  const { budget, rest } = splitAndCheckPrograms(
    tx,
    [COMPUTE_BUDGET_PROGRAM_ID, SystemProgram.programId, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, METADATA_PROGRAM_ID],
    "token creation",
  );
  checkComputeBudget(budget);
  if (expect.selfFunded === true) {
    const mint = pk(expect.mint);
    const msg = tx.compileMessage();
    const signers = msg.accountKeys.slice(0, msg.header.numRequiredSignatures);
    if (signers.length !== 2 || !signers[0]!.equals(user) || !signers.some((s) => s.equals(mint))) {
      bad("it needs signatures from accounts other than your wallet and the new token.");
    }
  }
  verifyCreateInstructions(sponsor, rest, expect);
}

/* ------------------------------------------------------------------ */
/* /manage                                                             */
/* ------------------------------------------------------------------ */

export type ManageActionName = "update" | "mint" | "revokeMint" | "revokeFreeze" | "lock" | "burn";

export type ManageExpect = {
  user: Key;
  /** The token being managed (mint address). */
  mint: Key;
  action: ManageActionName;
  /** mint: amount requested; burn: amount requested. Raw units. */
  rawAmount?: bigint;
  /** mint: wallet receiving the new supply (default: user). */
  recipient?: Key;
  decimals?: number;
  /** Token program of the mint, when known. Otherwise either is accepted. */
  tokenProgram?: Key;
};

export function verifyManageTx(tx: Transaction, expect: ManageExpect): void {
  const user = pk(expect.user);
  const mint = pk(expect.mint);
  const sponsor = requireSponsored(tx, user);
  const wantProgram = expect.tokenProgram ? pk(expect.tokenProgram) : null;
  if (wantProgram && !isToken(wantProgram)) bad("the token uses an unknown token program.");
  const { budget, rest } = splitAndCheckPrograms(
    tx,
    [COMPUTE_BUDGET_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, METADATA_PROGRAM_ID],
    "token management",
  );
  checkComputeBudget(budget);
  const programOk = (p: PublicKey) => isToken(p) && (!wantProgram || p.equals(wantProgram));
  const a = expect.action;

  const one = (what: string): TransactionInstruction => {
    if (rest.length !== 1) bad(`it has extra instructions that "${what}" never needs.`);
    return rest[0]!;
  };

  if (a === "update" || a === "lock") {
    const ix = one(a);
    if (!ix.programId.equals(METADATA_PROGRAM_ID) || ix.data[0] !== 15) bad("it is not a metadata update.");
    const k = ix.keys.map((x) => x.pubkey);
    if (k.length < 2 || !k[0]!.equals(metadataPdaFor(mint))) bad("it edits the metadata of a different token.");
    if (!k[1]!.equals(user)) bad("the metadata change is not authorised by your wallet.");
    const u = parseUpdateV2(ix.data);
    if (u.newUpdateAuthority) bad("it hands control of the token's metadata to another address.");
    if (u.primarySale) bad("it changes metadata flags that this page never sets.");
    if (a === "update" && (!u.hasData || u.isMutable !== null)) bad("it is not a plain name / logo edit.");
    if (a === "lock" && (u.hasData || u.isMutable !== false)) bad("it is not a plain metadata lock.");
    return;
  }

  if (a === "revokeMint" || a === "revokeFreeze") {
    const ix = one(a);
    if (!programOk(ix.programId) || ix.data[0] !== 6) bad("it is not an authority revoke.");
    const k = ix.keys.map((x) => x.pubkey);
    if (ix.data.length !== 3 || ix.data[2] !== 0) bad("it hands a token authority to another address instead of revoking it.");
    if (ix.data[1] !== (a === "revokeMint" ? 0 : 1)) bad("it changes a different authority than the one you chose.");
    if (k.length < 2 || !k[0]!.equals(mint) || !k[1]!.equals(user)) bad("it changes the authority of a different token.");
    return;
  }

  if (a === "burn") {
    const ix = one(a);
    if (!programOk(ix.programId)) bad("it is not a token burn.");
    const d = ix.data;
    const k = ix.keys.map((x) => x.pubkey);
    const checked = d[0] === 15;
    if (!(checked && d.length === 10) && !(d[0] === 8 && d.length === 9)) bad(`it contains a ${tokenIxName(d)} instruction instead of a burn.`);
    if (k.length < 3 || !k[1]!.equals(mint)) bad("it burns a different token than the one you chose.");
    if (!k[2]!.equals(user)) bad("the burn is not authorised by your wallet.");
    const amt = u64(d, 1);
    if (amt <= BigInt(0)) bad("it burns nothing.");
    if (expect.rawAmount === undefined) bad("it cannot be checked against your requested burn amount.");
    if (amt > expect.rawAmount!) bad("it would burn more than the amount you asked for.");
    if (checked && expect.decimals !== undefined && d[9] !== expect.decimals) bad("it uses the wrong token decimals.");
    return;
  }

  if (a === "mint") {
    if (rest.length !== 2) bad("it does not have the exact steps of a mint.");
    const recipient = expect.recipient ? pk(expect.recipient) : user;
    const [ataIx, mintIx] = rest as [TransactionInstruction, TransactionInstruction];
    if (!ataIx.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) bad("it does not start by preparing the receiving token account.");
    const { ata, tokenProgram } = checkAta(ataIx, sponsor, user, mint, recipient);
    if (!programOk(tokenProgram)) bad("it uses an unexpected token program.");
    const d = mintIx.data;
    const k = mintIx.keys.map((x) => x.pubkey);
    if (!mintIx.programId.equals(tokenProgram) || d[0] !== 7 || d.length !== 9) bad(`it contains a ${tokenIxName(d)} instruction instead of a mint.`);
    if (k.length < 3 || !k[0]!.equals(mint) || !k[1]!.equals(ata)) bad("it mints a different token or to a different account than you chose.");
    if (!k[2]!.equals(user)) bad("the mint is not authorised by your wallet.");
    const amt = u64(d, 1);
    if (amt <= BigInt(0)) bad("it mints nothing.");
    if (expect.rawAmount === undefined) bad("it cannot be checked against your requested mint amount.");
    if (amt > expect.rawAmount!) bad("it would mint more than the amount you asked for.");
    return;
  }

  bad("unknown action.");
}

/* ------------------------------------------------------------------ */
/* /pool                                                               */
/* ------------------------------------------------------------------ */

export type PoolExpect = {
  user: Key;
  baseMint: Key;
  quote: "SOL" | "USDC";
  /** Quote amount the user asked to deposit, raw units (lamports when quote is SOL). */
  quoteRaw: bigint;
  lockLiquidity?: boolean;
};

export function verifyPoolTx(tx: Transaction, expect: PoolExpect): void {
  const user = pk(expect.user);
  const baseMint = pk(expect.baseMint);
  const quoteMint = expect.quote === "SOL" ? WSOL_MINT_ADDRESS : USDC_MINT_ADDRESS;
  if (!tx.feePayer || !tx.feePayer.equals(user)) bad("the fee payer is not your wallet, so the transaction is not the one you asked for.");
  const { budget, rest } = splitAndCheckPrograms(
    tx,
    [COMPUTE_BUDGET_PROGRAM_ID, SystemProgram.programId, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, DAMM_V2_PROGRAM],
    "pool creation",
  );
  if (checkComputeBudget(budget) > MAX_USER_PRIORITY_FEE_LAMPORTS) bad("it carries an unreasonably high priority fee.");

  const wsolAta = ataFor(WSOL_MINT_ADDRESS, user, TOKEN_PROGRAM_ID);
  const solCap = (expect.quote === "SOL" ? expect.quoteRaw : BigInt(0)) + (expect.quote === "SOL" ? MAX_POOL_RENT_BUFFER_LAMPORTS : BigInt(0));
  let solOut = BigInt(0);
  let init = 0;
  let lock = 0;

  for (const ix of rest) {
    const d = ix.data;
    const k = ix.keys.map((x) => x.pubkey);
    if (ix.programId.equals(SystemProgram.programId)) {
      let t: string;
      try {
        t = SystemInstruction.decodeInstructionType(ix);
      } catch {
        bad("it has an unrecognised system instruction.");
      }
      if (t !== "Transfer") bad(`it has a system "${t}" instruction that pool creation never uses.`);
      const tr = SystemInstruction.decodeTransfer(ix);
      if (!tr.fromPubkey.equals(user)) bad("it moves SOL from an unexpected account.");
      if (!tr.toPubkey.equals(wsolAta)) bad("it sends your SOL to an address that is not your own wrapped-SOL account.");
      solOut += BigInt(tr.lamports.toString());
      if (solOut > solCap) bad("it would take more SOL from your wallet than the amount you asked to deposit.");
    } else if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      if (k.length < 4) bad("it has a malformed account-creation instruction.");
      const m = k[3]!;
      if (!m.equals(baseMint) && !m.equals(quoteMint)) bad("it creates a token account for an unrelated token.");
      checkAta(ix, user, user, m, user, true);
    } else if (ix.programId.equals(TOKEN_PROGRAM_ID) || ix.programId.equals(TOKEN_2022_PROGRAM_ID)) {
      if (d[0] === 17 && d.length === 1) {
        // SyncNative on the user's own wrapped-SOL account
        if (!ix.programId.equals(TOKEN_PROGRAM_ID) || k.length !== 1 || !k[0]!.equals(wsolAta)) bad("it wraps SOL into an account that is not yours.");
      } else if (d[0] === 9 && d.length === 1) {
        // CloseAccount: only the user's wrapped-SOL account, refunding the user
        if (!ix.programId.equals(TOKEN_PROGRAM_ID) || k.length < 3 || !k[0]!.equals(wsolAta) || !k[1]!.equals(user) || !k[2]!.equals(user)) {
          bad("it closes a token account that is not your own wrapped-SOL account, or refunds someone else.");
        }
      } else bad(`it contains a ${tokenIxName(d)} instruction that pool creation never uses.`);
    } else if (ix.programId.equals(DAMM_V2_PROGRAM)) {
      const disc = hex(d.subarray(0, 8));
      if (disc === DAMM_INITIALIZE_CUSTOMIZABLE_POOL) {
        // creator, position_nft_mint, position_nft_account, payer, pool_authority, pool, position, mint A, mint B, vaults…, payer token A/B
        if (k.length < 13) bad("it has a malformed pool-creation instruction.");
        if (!k[0]!.equals(user) || !k[3]!.equals(user)) bad("the new pool or its liquidity position would not belong to your wallet.");
        const mints = [k[7]!, k[8]!];
        const okMints = (mints[0]!.equals(baseMint) && mints[1]!.equals(quoteMint)) || (mints[0]!.equals(quoteMint) && mints[1]!.equals(baseMint));
        if (!okMints) bad("the pool is for different tokens than the ones you chose.");
        if (!isUserAta(k[11]!, user, mints[0]!) || !isUserAta(k[12]!, user, mints[1]!)) bad("the pool would take tokens from an account that is not your own.");
        init++;
      } else if (disc === DAMM_PERMANENT_LOCK_POSITION) {
        if (k.length < 4 || !k[3]!.equals(user)) bad("the position lock is not authorised by your wallet.");
        lock++;
      } else bad("it has a pool instruction this page never uses.");
    }
  }

  if (init !== 1 || lock > 1) bad("it does not have the exact steps of a pool creation.");
  if (expect.lockLiquidity !== undefined && (lock === 1) !== expect.lockLiquidity) bad("the liquidity lock setting differs from what you chose.");
}
