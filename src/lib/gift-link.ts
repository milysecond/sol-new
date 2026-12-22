import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { usdcMint } from "./usdc";
import type { Network } from "./network";
import { NATIVE_SOL_MINT, USDC_MAINNET, USDC_DEVNET } from "./wallet-tokens";
import {
  CNFT_GIFT_FUND_LAMPORTS,
  CORE_GIFT_FUND_LAMPORTS,
  PNFT_GIFT_FUND_LAMPORTS,
  PNFT_SWEEP_RENT_RESERVE_LAMPORTS,
  buildCnftTransferInstruction,
  buildCoreTransferV1Instruction,
  buildPnftTransferV1Instruction,
  inspectMintPnftMeta,
  isNftTokenHolding,
  type CnftTransferProof,
  type GiftNftItem,
  type GiftNftKind,
} from "./nft-gift";
import { buildV1Transaction } from "./solana-v1-tx";

export {
  CNFT_GIFT_FUND_LAMPORTS,
  CORE_GIFT_FUND_LAMPORTS,
  PNFT_GIFT_FUND_LAMPORTS,
  PNFT_SWEEP_RENT_RESERVE_LAMPORTS,
};

/** "SOL" | "USDC" | mint address */
export type GiftToken = string;
export const USDC_DECIMALS = 6;

export const CLAIM_FEE_LAMPORTS = 5000;

/** SOL float on gift wallet for SPL gifts (ATA rent + fees; rent refunded on close). */
export const SPL_GIFT_FUND_LAMPORTS = 2_100_000;
/** @deprecated use SPL_GIFT_FUND_LAMPORTS */
export const USDC_GIFT_FUND_LAMPORTS = SPL_GIFT_FUND_LAMPORTS;

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function createGiftKeypair(): { keypair: Keypair; secret: string } {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  return { keypair: Keypair.fromSeed(seed), secret: toBase64Url(seed) };
}

export function keypairFromSecret(secret: string): Keypair | null {
  try {
    const seed = fromBase64Url(secret);
    if (seed.length !== 32) return null;
    return Keypair.fromSeed(seed);
  } catch {
    return null;
  }
}

export function buildGiftUrl(
  secret: string,
  network: Network,
  message?: string,
  origin = "https://sol.new"
): string {
  const params = new URLSearchParams();
  if (network === "devnet") params.set("n", "d");
  if (message?.trim()) params.set("m", message.trim().slice(0, 80));
  const qs = params.toString();
  const base = origin.replace(/\/$/, "");
  // Security audit H4: the claim secret lives ONLY in the fragment, which is
  // never sent to the server, Cloudflare logs, analytics or link-preview bots.
  return `${base}/claim${qs ? `?${qs}` : ""}#${secret}`;
}

/** sessionStorage key holding an in-progress claim secret (per tab only). */
export const CLAIM_SECRET_SESSION_KEY = "solnew.claim.secret";

/**
 * Resolve gift secret from location.
 * Order: hash (current links) → legacy query `g`/`s` → legacy path `/claim/<secret>`.
 * Legacy forms are still accepted so old links keep working, but callers must
 * strip them from the URL right away (see scrubGiftSecretFromUrl).
 */
export function parseGiftSecretFromLocation(loc: {
  search?: string;
  hash?: string;
  pathname?: string;
}): string | null {
  const fromHash = parseGiftSecret(loc.hash || "");
  if (fromHash && fromHash.length > 20) return fromHash;
  try {
    const sp = new URLSearchParams(loc.search || "");
    const q = (sp.get("g") || sp.get("s") || "").trim();
    if (q.length > 20) return q;

    const path = (loc.pathname || "").replace(/\/+$/, "");
    const m = path.match(/^\/claim\/([A-Za-z0-9_-]{20,})$/);
    if (m?.[1]) return m[1];
  } catch {
    /* ignore */
  }
  return fromHash;
}

/**
 * Remove the gift secret from the address bar and history (audit H4).
 * Keeps only the non-secret `n` (network) and `m` (message) params.
 */
export function scrubGiftSecretFromUrl(): void {
  try {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const keep = new URLSearchParams();
    const n = sp.get("n");
    const m = sp.get("m");
    if (n) keep.set("n", n);
    if (m) keep.set("m", m);
    const qs = keep.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `/claim${qs ? `?${qs}` : ""}`,
    );
  } catch {
    /* ignore */
  }
}

export function parseGiftSecret(hash: string): string | null {
  const secret = hash.replace(/^#/, "").trim();
  return secret.length > 0 ? secret : null;
}

export function isNativeGiftToken(token: GiftToken | undefined): boolean {
  return !token || token === "SOL" || token === NATIVE_SOL_MINT;
}

export function isUsdcGiftToken(token: GiftToken | undefined, network: Network = "mainnet"): boolean {
  if (!token || token === "USDC") return token === "USDC";
  const u = usdcMint(network).toBase58();
  return token === u || token === USDC_MAINNET || token === USDC_DEVNET;
}

/** Parse UI amount → base units. */
export function giftAmountToBase(
  amountUi: number,
  token: GiftToken,
  decimals = 9
): number {
  if (!Number.isFinite(amountUi) || amountUi <= 0) return 0;
  if (isNativeGiftToken(token)) return Math.round(amountUi * 1e9);
  if (token === "USDC") return Math.round(amountUi * 1e6);
  const f = 10 ** decimals;
  return Math.round(amountUi * f);
}

export interface GiftTokenHolding {
  mint: string;
  amount: bigint;
  decimals: number;
  programId: PublicKey;
  isPnft?: boolean;
  ruleSet?: string | null;
}

export interface GiftCoreAsset {
  asset: string;
  collectionAddress: string | null;
  name?: string;
  symbol?: string;
  image?: string | null;
  collection?: string | null;
}

export interface GiftCnftAsset {
  asset: string;
  name?: string;
  symbol?: string;
  image?: string | null;
  collection?: string | null;
  tree?: string | null;
  leafId?: number | null;
}

export interface GiftContents {
  lamports: number;
  usdcBase: number;
  tokens: GiftTokenHolding[];
  coreAssets: GiftCoreAsset[];
  cnftAssets: GiftCnftAsset[];
}

export async function inspectGift(
  connection: Connection,
  giftPubkey: PublicKey,
  network: Network
): Promise<GiftContents> {
  const lamports = await connection.getBalance(giftPubkey, "confirmed");
  const tokens: GiftTokenHolding[] = [];

  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    try {
      const res = await connection.getParsedTokenAccountsByOwner(giftPubkey, { programId });
      for (const { account } of res.value) {
        const info = account.data.parsed?.info;
        if (!info) continue;
        const mint = info.mint as string;
        const ta = info.tokenAmount as { amount: string; decimals: number };
        const amount = BigInt(ta.amount || "0");
        if (amount <= BigInt(0)) continue;
        let isPnft = false;
        let ruleSet: string | null = null;
        if (isNftTokenHolding({ decimals: ta.decimals, amount })) {
          const meta = await inspectMintPnftMeta(connection, new PublicKey(mint));
          if (meta?.isPnft) {
            isPnft = true;
            ruleSet = meta.ruleSet;
          }
        }
        tokens.push({
          mint,
          amount,
          decimals: ta.decimals,
          programId,
          isPnft,
          ruleSet,
        });
      }
    } catch {
      /* ignore */
    }
  }

  const coreAssets: GiftCoreAsset[] = [];
  const cnftAssets: GiftCnftAsset[] = [];

  // Core & cNFTs have no SPL token accounts; discover them via /api/gift/nfts
  // when inspecting a gift link in the browser.
  if (typeof window !== "undefined" && typeof fetch === "function") {
    try {
      const res = await fetch(
        `/api/gift/nfts?owner=${encodeURIComponent(giftPubkey.toBase58())}&network=${encodeURIComponent(network)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const j = (await res.json()) as { ok?: boolean; items?: GiftNftItem[] };
        if (j.ok && Array.isArray(j.items)) {
          for (const item of j.items) {
            if (item.kind === "core") {
              coreAssets.push({
                asset: item.mint,
                collectionAddress: item.collectionAddress ?? null,
                name: item.name,
                symbol: item.symbol,
                image: item.image,
                collection: item.collection,
              });
            } else if (item.kind === "cnft") {
              cnftAssets.push({
                asset: item.mint,
                name: item.name,
                symbol: item.symbol,
                image: item.image,
                collection: item.collection,
                tree: item.tree ?? null,
                leafId: item.leafId ?? null,
              });
            }
          }
        }
      }
    } catch {
      /* ignore; SPL/SOL contents still returned */
    }
  }

  const usdc = usdcMint(network).toBase58();
  const usdcHold = tokens.find((t) => t.mint === usdc);
  const usdcBase = usdcHold ? Number(usdcHold.amount) : 0;

  return { lamports, usdcBase, tokens, coreAssets, cnftAssets };
}

export function buildSolGiftInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  amountLamports: number
): TransactionInstruction[] {
  return [
    SystemProgram.transfer({
      fromPubkey: sender,
      toPubkey: giftPubkey,
      lamports: amountLamports + CLAIM_FEE_LAMPORTS,
    }),
  ];
}

export function buildSplGiftInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  amountBase: number | bigint,
  mint: PublicKey,
  decimals: number,
  programId: PublicKey = TOKEN_PROGRAM_ID
): TransactionInstruction[] {
  const amount = typeof amountBase === "bigint" ? amountBase : BigInt(amountBase);
  const senderAta = getAssociatedTokenAddressSync(mint, sender, false, programId);
  const giftAta = getAssociatedTokenAddressSync(mint, giftPubkey, false, programId);
  return [
    createAssociatedTokenAccountIdempotentInstruction(
      sender,
      giftAta,
      giftPubkey,
      mint,
      programId
    ),
    createTransferCheckedInstruction(
      senderAta,
      mint,
      giftAta,
      sender,
      amount,
      decimals,
      [],
      programId
    ),
    SystemProgram.transfer({
      fromPubkey: sender,
      toPubkey: giftPubkey,
      lamports: SPL_GIFT_FUND_LAMPORTS,
    }),
  ];
}

export function buildUsdcGiftInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  amountBase: number,
  network: Network
): TransactionInstruction[] {
  return buildSplGiftInstructions(
    sender,
    giftPubkey,
    amountBase,
    usdcMint(network),
    USDC_DECIMALS,
    TOKEN_PROGRAM_ID
  );
}

export function buildPnftGiftInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  mint: PublicKey,
  programId: PublicKey = TOKEN_PROGRAM_ID,
  ruleSet?: string | null
): TransactionInstruction[] {
  return [
    buildPnftTransferV1Instruction({
      mint,
      sourceOwner: sender,
      destinationOwner: giftPubkey,
      authority: sender,
      payer: sender,
      tokenProgramId: programId,
      ruleSet: ruleSet ? new PublicKey(ruleSet) : null,
    }),
    SystemProgram.transfer({
      fromPubkey: sender,
      toPubkey: giftPubkey,
      lamports: PNFT_GIFT_FUND_LAMPORTS,
    }),
  ];
}

export function buildCoreGiftInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  asset: PublicKey,
  collectionAddress?: string | null,
): TransactionInstruction[] {
  return [
    buildCoreTransferV1Instruction({
      asset,
      collection: collectionAddress ? new PublicKey(collectionAddress) : null,
      payer: sender,
      authority: sender,
      newOwner: giftPubkey,
    }),
    SystemProgram.transfer({
      fromPubkey: sender,
      toPubkey: giftPubkey,
      lamports: CORE_GIFT_FUND_LAMPORTS,
    }),
  ];
}

export function buildCnftGiftInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  proof: CnftTransferProof,
): TransactionInstruction[] {
  return [
    buildCnftTransferInstruction({
      merkleTree: new PublicKey(proof.merkleTree),
      leafOwner: sender,
      leafDelegate: proof.leafDelegate ? new PublicKey(proof.leafDelegate) : sender,
      newLeafOwner: giftPubkey,
      root: proof.root,
      dataHash: proof.dataHash,
      creatorHash: proof.creatorHash,
      nonce: proof.nonce,
      index: proof.index,
      proof: proof.proof,
      canopyDepth: proof.canopyDepth ?? 0,
    }),
    SystemProgram.transfer({
      fromPubkey: sender,
      toPubkey: giftPubkey,
      lamports: CNFT_GIFT_FUND_LAMPORTS,
    }),
  ];
}

export function buildGiftFundingInstructions(
  sender: PublicKey,
  giftPubkey: PublicKey,
  amountBase: number | bigint,
  token: GiftToken,
  network: Network,
  opts?: {
    decimals?: number;
    programId?: string;
    isPnft?: boolean;
    ruleSet?: string | null;
    nftKind?: GiftNftKind;
    collectionAddress?: string | null;
    cnftProof?: CnftTransferProof | null;
  }
): TransactionInstruction[] {
  if (isNativeGiftToken(token)) {
    return buildSolGiftInstructions(sender, giftPubkey, Number(amountBase));
  }
  if (token === "USDC") {
    return buildUsdcGiftInstructions(sender, giftPubkey, Number(amountBase), network);
  }
  const mint = new PublicKey(token);
  if (opts?.nftKind === "core") {
    return buildCoreGiftInstructions(
      sender,
      giftPubkey,
      mint,
      opts.collectionAddress,
    );
  }
  if (opts?.nftKind === "cnft") {
    if (!opts.cnftProof) {
      throw new Error("Missing cNFT Merkle proof for funding transaction");
    }
    return buildCnftGiftInstructions(sender, giftPubkey, opts.cnftProof);
  }
  const decimals = opts?.decimals ?? 6;
  const programId = opts?.programId
    ? new PublicKey(opts.programId)
    : TOKEN_PROGRAM_ID;
  if (opts?.isPnft) {
    return buildPnftGiftInstructions(
      sender,
      giftPubkey,
      mint,
      programId,
      opts.ruleSet
    );
  }
  return buildSplGiftInstructions(
    sender,
    giftPubkey,
    amountBase,
    mint,
    decimals,
    programId
  );
}

export async function sweepGift(
  connection: Connection,
  gift: Keypair,
  destination: PublicKey,
  network: Network,
  opts?: {
    /** When set, sol.new (or other) pays fees + ATA rent; gift still signs transfers */
    feePayer?: PublicKey;
  }
): Promise<{ signature: string; lamports: number; usdcBase: number; sponsored?: boolean }> {
  const contents = await inspectGift(connection, gift.publicKey, network);
  const ixs: TransactionInstruction[] = [];
  const pnftCount = contents.tokens.filter((t) => t.isPnft).length;
  const hasPnft = pnftCount > 0;
  const hasCore = contents.coreAssets.length > 0;
  const hasCnft = contents.cnftAssets.length > 0;
  // /api/sponsor allowlists plain SPL/System/ATA only; pNFT, Core, and cNFT
  // gifts carry their own SOL float and self-pay via Solana v1 tx (4,096 B).
  const sponsored = Boolean(opts?.feePayer) && !hasPnft && !hasCore && !hasCnft;
  const payer = sponsored ? opts!.feePayer! : gift.publicKey;

  for (const t of contents.tokens) {
    const mint = new PublicKey(t.mint);
    const giftAta = getAssociatedTokenAddressSync(
      mint,
      gift.publicKey,
      false,
      t.programId
    );
    if (t.isPnft) {
      ixs.push(
        buildPnftTransferV1Instruction({
          mint,
          sourceOwner: gift.publicKey,
          destinationOwner: destination,
          authority: gift.publicKey,
          payer,
          tokenProgramId: t.programId,
          ruleSet: t.ruleSet ? new PublicKey(t.ruleSet) : null,
        }),
        createCloseAccountInstruction(
          giftAta,
          destination,
          gift.publicKey,
          [],
          t.programId
        )
      );
      continue;
    }
    const destAta = getAssociatedTokenAddressSync(
      mint,
      destination,
      false,
      t.programId
    );
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        payer,
        destAta,
        destination,
        mint,
        t.programId
      ),
      createTransferCheckedInstruction(
        giftAta,
        mint,
        destAta,
        gift.publicKey,
        t.amount,
        t.decimals,
        [],
        t.programId
      ),
      createCloseAccountInstruction(
        giftAta,
        destination,
        gift.publicKey,
        [],
        t.programId
      )
    );
  }

  for (const c of contents.coreAssets) {
    ixs.push(
      buildCoreTransferV1Instruction({
        asset: new PublicKey(c.asset),
        collection: c.collectionAddress ? new PublicKey(c.collectionAddress) : null,
        payer,
        authority: gift.publicKey,
        newOwner: destination,
      }),
    );
  }

  for (const c of contents.cnftAssets) {
    // Always fetch a fresh Merkle proof right before sweeping because the root
    // changed when the funding transaction landed.
    const proofRes = await fetch(
      `/api/gift/cnft-proof?id=${encodeURIComponent(c.asset)}&network=${encodeURIComponent(network)}`,
      { cache: "no-store" },
    );
    const proofJson = (await proofRes.json().catch(() => null)) as {
      ok?: boolean;
      proof?: CnftTransferProof;
      error?: string;
    } | null;
    if (!proofRes.ok || !proofJson?.ok || !proofJson.proof) {
      throw new Error(
        proofJson?.error || "Could not fetch fresh cNFT proof — try again in a few seconds.",
      );
    }
    const p = proofJson.proof;
    ixs.push(
      buildCnftTransferInstruction({
        merkleTree: new PublicKey(p.merkleTree),
        leafOwner: gift.publicKey,
        leafDelegate: gift.publicKey,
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

  // Leave a fee (+ pNFT CPI rent headroom for dest ATA & TokenRecord) when gift pays for itself
  const priorityFeeLamports = hasPnft || hasCore || hasCnft ? 1_000 : 0;
  const pnftReserve = hasPnft ? pnftCount * PNFT_SWEEP_RENT_RESERVE_LAMPORTS : 0;
  const reserve = sponsored ? 0 : CLAIM_FEE_LAMPORTS + priorityFeeLamports + pnftReserve;
  const lamports = contents.lamports - reserve;
  if (
    lamports <= 0 &&
    contents.tokens.length === 0 &&
    contents.coreAssets.length === 0 &&
    contents.cnftAssets.length === 0
  ) {
    throw new Error("This gift is empty — it may have already been claimed.");
  }
  if (lamports > 0) {
    ixs.push(
      SystemProgram.transfer({
        fromPubkey: gift.publicKey,
        toPubkey: destination,
        lamports,
      })
    );
  }

  if (!ixs.length) {
    throw new Error("Nothing to claim");
  }

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  if (sponsored) {
    const tx = new Transaction().add(...ixs);
    tx.recentBlockhash = blockhash;
    tx.feePayer = payer;
    tx.partialSign(gift);
    // Return unsigned-by-fee-payer tx for /api/sponsor
    return {
      signature: Buffer.from(
        tx.serialize({ requireAllSignatures: false, verifySignatures: false })
      ).toString("base64"),
      lamports: Math.max(lamports, 0),
      usdcBase: contents.usdcBase,
      sponsored: true,
    };
  }

  // Unsponsored sweeps use Solana v1 transactions (SIMD-0385, 4,096-byte format)
  const v1 = buildV1Transaction({
    feePayer: payer,
    recentBlockhash: blockhash,
    instructions: ixs,
    config: {
      computeUnitLimit: hasPnft
        ? 280_000
        : hasCnft || hasCore
          ? 200_000
          : contents.tokens.length > 0
            ? 150_000
            : 50_000,
      loadedAccountsDataSizeLimit: 4 * 1024 * 1024,
      priorityFeeLamports,
    },
    signers: [{ publicKey: gift.publicKey, secretKey: gift.secretKey }],
    requireAllSignatures: true,
  });

  const signature = await connection.sendRawTransaction(v1.raw, {
    skipPreflight: false,
    maxRetries: 3,
  });
  await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    "confirmed"
  );
  return {
    signature,
    lamports: Math.max(lamports, 0),
    usdcBase: contents.usdcBase,
    sponsored: false,
  };
}

export interface GiftLinkEntry {
  pubkey: string;
  url: string;
  amount: number;
  token?: GiftToken;
  symbol?: string;
  /** @deprecated use symbol */
  tokenSymbol?: string;
  decimals?: number;
  /** Optional logo for unclaimed list */
  icon?: string;
  /** Optional NFT metadata for unclaimed list & confirmation */
  isNft?: boolean;
  isPnft?: boolean;
  nftName?: string;
  nftImage?: string;
  network: Network;
  createdAt: string;
}

const STORAGE_KEY = "sol.new.giftLinks";

export function loadGiftLinks(): GiftLinkEntry[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveGiftLink(entry: GiftLinkEntry) {
  const links = loadGiftLinks().filter((l) => l.pubkey !== entry.pubkey);
  links.unshift(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(links.slice(0, 50)));
}

export function removeGiftLink(pubkey: string) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(loadGiftLinks().filter((l) => l.pubkey !== pubkey))
  );
}

export function giftTokenLabel(token?: GiftToken, symbol?: string): string {
  if (!token || isNativeGiftToken(token)) return "SOL";
  if (token === "USDC") return "USDC";
  if (symbol && !symbol.includes("…") && symbol.length <= 16) return symbol;
  // Avoid mint-looking symbols like fEbi…
  if (symbol && /^[1-9A-HJ-NP-Za-km-z]{3,4}…/.test(symbol)) {
    /* fall through */
  } else if (symbol) {
    return symbol;
  }
  if (typeof token === "string" && token.length >= 32) {
    return `${token.slice(0, 4)}…${token.slice(-4)}`;
  }
  return String(token || "TOKEN");
}

/** Public on-chain gift wallet page (no secret). */
export function giftPublicUrl(pubkey: string, origin = "https://sol.new"): string {
  return `${origin.replace(/\/$/, "")}/address/${pubkey}`;
}

/** Absolute claim URL preserving #secret. */
export function giftClaimUrlAbsolute(
  entry: Pick<GiftLinkEntry, "url">,
  origin = typeof window !== "undefined" ? window.location.origin : "https://sol.new",
): string {
  const raw = (entry.url || "").trim();
  if (!raw) return `${origin}/gift`;
  try {
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith("/")) return `${origin}${raw}`;
    if (raw.startsWith("#")) return `${origin}/claim${raw}`;
    return `${origin}/${raw.replace(/^\//, "")}`;
  } catch {
    return raw;
  }
}
