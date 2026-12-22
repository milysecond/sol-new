/**
 * Pure domain logic, validation, authorization, and Solana v1 transaction
 * builders for @handle X (Twitter) gifts on sol.new.
 */
import {
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import nacl from "tweetnacl";
import {
  buildGiftFundingInstructions,
  isNativeGiftToken,
  type GiftToken,
} from "@/lib/gift-link";
import {
  buildV1Transaction,
  parseV1Transaction,
  type BuiltV1Transaction,
  type V1Signer,
} from "@/lib/solana-v1-tx";
import type { Network } from "@/lib/network";
import {
  PNFT_SWEEP_RENT_RESERVE_LAMPORTS,
  buildCnftTransferInstruction,
  buildCoreTransferV1Instruction,
  buildPnftTransferV1Instruction,
  type CnftTransferProof,
  type GiftNftKind,
} from "@/lib/nft-gift";

export const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
export const X_GIFT_MIN_EXPIRY_SEC = 3_600; // 1 hour
export const X_GIFT_MAX_EXPIRY_SEC = 2_592_000; // 30 days
export const X_GIFT_DEFAULT_EXPIRY_SEC = 604_800; // 7 days
/**
 * Loaded-accounts data size limit for X gift v1 txs. In v1 this defaults to 0 when
 * unset, and the limit counts every loaded account INCLUDING executable programs
 * (Token, ATA, System, Memo are several hundred KB), so 64 KiB failed on mainnet
 * with MaxLoadedAccountsDataSizeExceeded. 4 MiB matches the network default budget.
 */
export const X_GIFT_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4 * 1024 * 1024;

export const SPL_MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);

export type XGiftStatus =
  | "awaiting_funding"
  | "funded"
  | "claiming"
  | "claimed"
  | "refunding"
  | "refunded"
  | "canceled";

export interface XGiftPublic {
  id: string;
  giftPubkey: string;
  sender: string;
  recipientHandle: string;
  recipientXId: string | null;
  token: string;
  mint: string | null;
  decimals: number;
  programId: string | null;
  amountBase: string;
  message: string | null;
  network: Network;
  status: XGiftStatus;
  expiresAt: number;
  claimedBy: string | null;
  claimSig: string | null;
  refundSig: string | null;
  fundingSig: string | null;
  createdAt: number;
}

export interface XGiftRow extends XGiftPublic {
  encSeed: string;
  encIv: string;
}

export interface XSessionUser {
  xId: string;
  username: string;
}

/**
 * Validate and normalize an X handle: trims whitespace, strips a single leading
 * "@", checks /^[A-Za-z0-9_]{1,15}$/, and returns lowercase. Returns null if invalid.
 */
/** X routes that are not profile handles (rejected when pasted as x.com/<path>). */
export const X_RESERVED_PATHS = new Set([
  "home", "i", "search", "explore", "settings", "intent", "notifications", "messages",
  "compose", "login", "logout", "signup", "tos", "privacy", "about", "hashtag", "share",
  "account", "download", "jobs", "help",
]);

const X_URL_RE =
  /^(?:https?:\/\/)?(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com\/([^\s?#]*)(?:[?#]\S*)?$/i;

export type XHandleInput = { handle: string; fromUrl: boolean } | { handle: null; fromUrl: boolean; reserved?: boolean };

/**
 * Parse user input for an X handle: plain handles ("elonmusk", "@elonmusk") or
 * pasted X / Twitter profile or tweet URLs ("https://x.com/elonmusk?s=11",
 * "https://twitter.com/priyansh_ptl18/status/123?s=20", "mobile.x.com/elonmusk").
 * Keeps the input's casing; reserved X paths (x.com/home, x.com/i/..., etc.) are invalid.
 */
export function parseXHandleInput(raw: unknown): XHandleInput {
  if (typeof raw !== "string") return { handle: null, fromUrl: false };
  const trimmed = raw.trim();
  const url = trimmed.match(X_URL_RE);
  if (url) {
    const segments = url[1].split("/").filter(Boolean);
    let first = segments[0] ?? "";
    try {
      first = decodeURIComponent(first);
    } catch {
      /* keep raw */
    }
    if (first.startsWith("@")) first = first.slice(1);
    if (!first) return { handle: null, fromUrl: true };
    if (X_RESERVED_PATHS.has(first.toLowerCase())) return { handle: null, fromUrl: true, reserved: true };
    if (!X_HANDLE_RE.test(first)) return { handle: null, fromUrl: true };
    return { handle: first, fromUrl: true };
  }
  // Looks like a URL but not an X/Twitter URL -> invalid.
  if (/^(?:https?:\/\/|www\.)/i.test(trimmed) || /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmed)) {
    return { handle: null, fromUrl: true };
  }
  const stripped = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
  if (!X_HANDLE_RE.test(stripped)) return { handle: null, fromUrl: false };
  return { handle: stripped, fromUrl: false };
}

/**
 * Validate and normalize an X handle (or pasted X/Twitter URL): returns the
 * lowercase username, or null if invalid / a reserved X path.
 */
export function normalizeXHandle(raw: unknown): string | null {
  const parsed = parseXHandleInput(raw);
  return parsed.handle ? parsed.handle.toLowerCase() : null;
}

/** Validate expiry seconds (3600..2592000, default 604800). */
export function parseExpirySec(
  raw: unknown,
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: X_GIFT_DEFAULT_EXPIRY_SEC };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { ok: false, error: "Expiry must be an integer number of seconds" };
  }
  if (n < X_GIFT_MIN_EXPIRY_SEC || n > X_GIFT_MAX_EXPIRY_SEC) {
    return {
      ok: false,
      error: "Expiry must be between 1 hour and 30 days",
    };
  }
  return { ok: true, value: n };
}

/**
 * Add thousands commas to a plain decimal string without touching precision:
 * splits integer and fractional parts and groups only the integer part.
 * Non-numeric strings (empty, partial input like "1.") are returned unchanged.
 * "1000" -> "1,000", "1234567.89" -> "1,234,567.89", "0.01" -> "0.01".
 */
export function formatWithThousandsCommas(value: string | number | bigint): string {
  const s = String(value).trim();
  const m = /^(-?)(\d+)(\.\d*)?$/.exec(s);
  if (!m) return String(value);
  const grouped = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${m[1]}${grouped}${m[3] ?? ""}`;
}

/** Format base-unit gift amount into a clean UI string (with thousands commas). */
export function formatXGiftAmount(amountBase: string | bigint, decimals: number): string {
  const raw = typeof amountBase === "bigint" ? amountBase : BigInt(amountBase || "0");
  if (decimals <= 0) return formatWithThousandsCommas(raw.toString());
  const base = BigInt(10) ** BigInt(decimals);
  const whole = raw / base;
  const frac = raw % base;
  if (frac === BigInt(0)) return formatWithThousandsCommas(whole.toString());
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${formatWithThousandsCommas(whole.toString())}.${fracStr.slice(0, Math.min(fracStr.length, 6))}`;
}

/** Format a short label for a gift token (SOL, USDC, or truncated mint). */
export function xGiftTokenLabel(token: string, mint?: string | null): string {
  if (!token || token === "SOL" || token === "So11111111111111111111111111111111111111112") {
    return "SOL";
  }
  if (token === "USDC") return "USDC";
  if (token.length <= 12) return token;
  const m = mint || token;
  return `${m.slice(0, 4)}…${m.slice(-4)}`;
}

/** Pure authorization check for claiming an X gift. */
export function checkClaimAuthorization(
  gift: Pick<XGiftPublic, "status" | "expiresAt" | "recipientHandle" | "recipientXId">,
  user: XSessionUser | null,
  nowSec = Math.floor(Date.now() / 1000),
): { ok: true } | { ok: false; status: number; error: string } {
  if (!user || !user.xId || !user.username) {
    return { ok: false, status: 401, error: "Sign in with X to claim this gift" };
  }
  if (gift.status === "claimed") {
    return { ok: false, status: 409, error: "This gift has already been claimed" };
  }
  if (gift.status === "refunded") {
    return { ok: false, status: 410, error: "This gift was refunded to the sender" };
  }
  if (gift.status === "awaiting_funding") {
    return { ok: false, status: 409, error: "This gift has not been funded yet" };
  }
  if (gift.status !== "funded") {
    return { ok: false, status: 409, error: "Gift is currently being processed — try again in a moment" };
  }
  if (nowSec >= gift.expiresAt) {
    return { ok: false, status: 410, error: "This gift has expired" };
  }
  if (gift.recipientXId) {
    if (user.xId !== gift.recipientXId) {
      return {
        ok: false,
        status: 403,
        error: `This gift is locked to the original @${gift.recipientHandle} X account`,
      };
    }
    return { ok: true };
  }
  if (user.username.toLowerCase() !== gift.recipientHandle.toLowerCase()) {
    return {
      ok: false,
      status: 403,
      error: `Signed in as @${user.username}, but this gift is for @${gift.recipientHandle}`,
    };
  }
  return { ok: true };
}

/** Pure authorization check for refunding an expired X gift. */
export function checkRefundAuthorization(
  gift: Pick<XGiftPublic, "sender" | "status" | "expiresAt">,
  senderWallet: string,
  nowSec = Math.floor(Date.now() / 1000),
): { ok: true } | { ok: false; status: number; error: string } {
  if (!senderWallet || gift.sender !== senderWallet) {
    return { ok: false, status: 403, error: "Only the original sender can refund this gift" };
  }
  if (gift.status === "claimed") {
    return { ok: false, status: 409, error: "This gift was already claimed" };
  }
  if (gift.status === "refunded") {
    return { ok: false, status: 409, error: "This gift was already refunded" };
  }
  if (gift.status !== "funded") {
    return { ok: false, status: 409, error: "Gift cannot be refunded in its current state" };
  }
  if (nowSec < gift.expiresAt) {
    return {
      ok: false,
      status: 400,
      error: "Gift has not expired yet — refunds unlock after expiry",
    };
  }
  return { ok: true };
}

/** Build an SPL Memo v2 instruction (UTF-8 text, no required signers). */
export function buildMemoInstruction(text: string): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_MEMO_PROGRAM_ID,
    keys: [],
    data: Buffer.from(text, "utf8"),
  });
}

export function xGiftClaimMemo(giftId: string, recipientHandle: string): string {
  return `sol.new X gift ${giftId} to @${recipientHandle.toLowerCase()}`;
}

export function xGiftRefundMemo(giftId: string): string {
  return `sol.new X gift ${giftId} refund`;
}

export function xGiftFundMemo(giftId: string, recipientHandle: string): string {
  return `sol.new X gift ${giftId} for @${recipientHandle.toLowerCase()}`;
}

/**
 * Build an unsigned Solana v1 transaction (SIMD-0385) funding an X gift escrow.
 * Includes an SPL Memo recording the gift ID and recipient handle.
 */
export function buildXGiftFundingV1Tx(params: {
  giftId: string;
  recipientHandle: string;
  sender: PublicKey;
  giftPubkey: PublicKey;
  amountBase: bigint;
  token: GiftToken;
  network: Network;
  decimals: number;
  programId?: string;
  isPnft?: boolean;
  ruleSet?: string | null;
  nftKind?: GiftNftKind;
  collectionAddress?: string | null;
  cnftProof?: CnftTransferProof | null;
  recentBlockhash: string;
  priorityFeeLamports?: number;
}): BuiltV1Transaction {
  const ixs = buildGiftFundingInstructions(
    params.sender,
    params.giftPubkey,
    params.amountBase,
    params.token,
    params.network,
    {
      decimals: params.decimals,
      programId: params.programId,
      isPnft: params.isPnft,
      ruleSet: params.ruleSet,
      nftKind: params.nftKind,
      collectionAddress: params.collectionAddress,
      cnftProof: params.cnftProof,
    },
  );
  ixs.push(buildMemoInstruction(xGiftFundMemo(params.giftId, params.recipientHandle)));

  return buildV1Transaction({
    feePayer: params.sender,
    recentBlockhash: params.recentBlockhash,
    instructions: ixs,
    config: {
      computeUnitLimit: params.isPnft
        ? 250_000
        : params.nftKind === "core" || params.nftKind === "cnft"
          ? 200_000
          : isNativeGiftToken(params.token)
            ? 50_000
            : 120_000,
      loadedAccountsDataSizeLimit: X_GIFT_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
      priorityFeeLamports: params.priorityFeeLamports ?? 1_000,
    },
    signers: [],
    requireAllSignatures: false,
  });
}

/**
 * Sign a Solana v1 transaction's messageBytes with a single keypair and splice
 * the 64-byte signature into the matching required signer slot.
 */
export function signV1TransactionWithKeypair(
  raw: Uint8Array,
  secretKey: Uint8Array,
  publicKey: string,
): Uint8Array {
  const parsed = parseV1Transaction(raw);
  const signerIdx = parsed.accountKeys
    .slice(0, parsed.numRequiredSignatures)
    .indexOf(publicKey);
  if (signerIdx < 0) {
    throw new Error(`Keypair ${publicKey} is not a required signer on this v1 transaction`);
  }
  const sig = nacl.sign.detached(parsed.messageBytes, secretKey);
  const out = new Uint8Array(raw);
  const offset = parsed.messageBytes.length + signerIdx * 64;
  out.set(sig, offset);
  return out;
}

export interface SweepTokenBalance {
  mint: string;
  amount: bigint;
  decimals: number;
  programId: string;
  isPnft?: boolean;
  ruleSet?: string | null;
}

export interface SweepCoreAsset {
  asset: string;
  collectionAddress?: string | null;
}

/**
 * Build a signed Solana v1 transaction (SIMD-0385) sweeping an X gift escrow
 * to `destination` (claim or refund), with an on-chain SPL Memo instruction.
 * Supports SPL, Token-2022, pNFT, Metaplex Core, and Bubblegum cNFT assets,
 * with sponsored fees (feePayerKeypair) or self-paid fallback.
 */
export function buildXGiftSweepV1Tx(params: {
  giftKeypair: Keypair;
  destination: PublicKey;
  lamports: number;
  tokens: SweepTokenBalance[];
  coreAssets?: SweepCoreAsset[];
  cnftAssets?: CnftTransferProof[];
  memo: string;
  recentBlockhash: string;
  feePayerKeypair?: Keypair | null;
  priorityFeeLamports?: number;
}): BuiltV1Transaction {
  const {
    giftKeypair,
    destination,
    lamports,
    tokens,
    coreAssets = [],
    cnftAssets = [],
    memo,
    recentBlockhash,
    feePayerKeypair,
  } = params;
  const priorityFeeLamports = params.priorityFeeLamports ?? 1_000;
  const sponsored = Boolean(
    feePayerKeypair && !feePayerKeypair.publicKey.equals(giftKeypair.publicKey),
  );
  const payerPubkey = sponsored ? feePayerKeypair!.publicKey : giftKeypair.publicKey;
  const ixs: TransactionInstruction[] = [];

  let hasPnft = false;
  let giftPaidPnftReserve = 0;
  for (const t of tokens) {
    if (t.amount <= BigInt(0)) continue;
    const mint = new PublicKey(t.mint);
    const programId = t.programId ? new PublicKey(t.programId) : TOKEN_PROGRAM_ID;
    const giftAta = getAssociatedTokenAddressSync(
      mint,
      giftKeypair.publicKey,
      false,
      programId,
    );
    if (t.isPnft) {
      hasPnft = true;
      // Prefer the escrow's own pNFT SOL float to pay dest ATA + TokenRecord rent
      // so the sponsor fee payer only covers network fees.
      const canGiftPayRent =
        lamports - giftPaidPnftReserve >= PNFT_SWEEP_RENT_RESERVE_LAMPORTS + 10_000;
      const transferPayer = canGiftPayRent ? giftKeypair.publicKey : payerPubkey;
      if (canGiftPayRent) {
        giftPaidPnftReserve += PNFT_SWEEP_RENT_RESERVE_LAMPORTS;
      }
      ixs.push(
        buildPnftTransferV1Instruction({
          mint,
          sourceOwner: giftKeypair.publicKey,
          destinationOwner: destination,
          authority: giftKeypair.publicKey,
          payer: transferPayer,
          tokenProgramId: programId,
          ruleSet: t.ruleSet ? new PublicKey(t.ruleSet) : null,
        }),
        createCloseAccountInstruction(
          giftAta,
          sponsored && !canGiftPayRent ? payerPubkey : destination,
          giftKeypair.publicKey,
          [],
          programId,
        ),
      );
      continue;
    }
    const destAta = getAssociatedTokenAddressSync(
      mint,
      destination,
      false,
      programId,
    );
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        payerPubkey,
        destAta,
        destination,
        mint,
        programId,
      ),
      createTransferCheckedInstruction(
        giftAta,
        mint,
        destAta,
        giftKeypair.publicKey,
        t.amount,
        t.decimals,
        [],
        programId,
      ),
      createCloseAccountInstruction(
        giftAta,
        sponsored ? payerPubkey : destination,
        giftKeypair.publicKey,
        [],
        programId,
      ),
    );
  }

  for (const c of coreAssets) {
    ixs.push(
      buildCoreTransferV1Instruction({
        asset: new PublicKey(c.asset),
        collection: c.collectionAddress ? new PublicKey(c.collectionAddress) : null,
        payer: payerPubkey,
        authority: giftKeypair.publicKey,
        newOwner: destination,
      }),
    );
  }

  for (const p of cnftAssets) {
    ixs.push(
      buildCnftTransferInstruction({
        merkleTree: new PublicKey(p.merkleTree),
        leafOwner: giftKeypair.publicKey,
        leafDelegate: giftKeypair.publicKey,
        newLeafOwner: destination,
        root: p.root,
        dataHash: p.dataHash,
        creatorHash: p.creatorHash,
        nonce: p.nonce,
        index: p.index,
        proof: p.proof,
        canopyDepth: p.canopyDepth ?? 0,
      }),
    );
  }

  const hasCoreOrCnft = coreAssets.length > 0 || cnftAssets.length > 0;

  // Sweep SOL lamports from escrow
  const selfFeeReserve = sponsored ? 0 : 5_000 + priorityFeeLamports;
  const sendLamports = Math.max(0, lamports - selfFeeReserve - giftPaidPnftReserve);
  if (sendLamports > 0) {
    ixs.push(
      SystemProgram.transfer({
        fromPubkey: giftKeypair.publicKey,
        toPubkey: destination,
        lamports: sendLamports,
      }),
    );
  }

  if (ixs.length === 0) {
    throw new Error("Gift escrow is empty — nothing to sweep");
  }

  ixs.push(buildMemoInstruction(memo));

  const signers: V1Signer[] = [
    {
      publicKey: giftKeypair.publicKey,
      secretKey: giftKeypair.secretKey,
    },
  ];
  if (sponsored && feePayerKeypair) {
    signers.push({
      publicKey: feePayerKeypair.publicKey,
      secretKey: feePayerKeypair.secretKey,
    });
  }

  return buildV1Transaction({
    feePayer: payerPubkey,
    recentBlockhash,
    instructions: ixs,
    config: {
      computeUnitLimit: hasPnft
        ? 280_000
        : hasCoreOrCnft
          ? 200_000
          : tokens.length > 0
            ? 150_000
            : 50_000,
      loadedAccountsDataSizeLimit: X_GIFT_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
      priorityFeeLamports,
    },
    signers,
    requireAllSignatures: true,
  });
}

/** Pure check: can this sender cancel this gift draft? Only unfunded drafts. */
export function checkCancelEligibility(
  gift: Pick<XGiftPublic, "sender" | "status">,
  senderWallet: string,
): { ok: true } | { ok: false; status: number; error: string } {
  if (!senderWallet || gift.sender !== senderWallet) {
    return { ok: false, status: 403, error: "Only the original sender can cancel this gift" };
  }
  if (gift.status !== "awaiting_funding") {
    return {
      ok: false,
      status: 409,
      error:
        gift.status === "canceled"
          ? "This gift draft was already canceled"
          : "Only gifts that were never funded can be canceled — use refund after expiry instead",
    };
  }
  return { ok: true };
}

/** Hide canceled drafts from lists. */
export function filterVisibleSentXGifts<T extends Pick<XGiftPublic, "status">>(gifts: T[]): T[] {
  return gifts.filter((g) => g.status !== "canceled");
}
