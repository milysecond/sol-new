import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getMint,
} from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import {
  CLAIM_FEE_LAMPORTS,
  CNFT_GIFT_FUND_LAMPORTS,
  CORE_GIFT_FUND_LAMPORTS,
  PNFT_GIFT_FUND_LAMPORTS,
  SPL_GIFT_FUND_LAMPORTS,
  buildGiftFundingInstructions,
  buildGiftUrl,
  createGiftKeypair,
  giftAmountToBase,
  isNativeGiftToken,
  isUsdcGiftToken,
  type GiftToken,
} from "@/lib/gift-link";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import {
  METAPLEX_BUBBLEGUM_PROGRAM_ID,
  METAPLEX_CORE_PROGRAM_ID,
  inspectMintPnftMeta,
  isNftTokenHolding,
  type CnftTransferProof,
  type GiftNftKind,
} from "@/lib/nft-gift";
import {
  fetchCnftTransferProofServer,
  resolveCoreAssetServer,
} from "@/lib/gift-nft-server";
import { buildV1Transaction } from "@/lib/solana-v1-tx";

export const dynamic = "force-dynamic";

const RATE_LIMIT = 30;
const WINDOW_MS = 60_000;

/** Turso-backed per-IP limit (audit M-2); fails closed on a store error. */
async function isRateLimited(ip: string): Promise<boolean> {
  try {
    return Boolean(await hitRateLimits([{ key: `gift-create:ip:${ip}`, limit: RATE_LIMIT, windowSec: WINDOW_MS / 1000 }]));
  } catch {
    return true;
  }
}

function isPubkeyish(s: unknown): s is string {
  if (typeof s !== "string" || s.length < 32 || s.length > 64) return false;
  try {
    // eslint-disable-next-line no-new
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

function requestOrigin(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || "https";
  if (host) return `${proto}://${host}`;
  return "https://sol.new";
}

async function resolveMintMeta(
  connection: Connection,
  mintStr: string
): Promise<{ decimals: number; programId: string }> {
  const mint = new PublicKey(mintStr);
  // Token-2022 first — most meme mints; wrong Tokenkeg → "incorrect program id"
  for (const programId of [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID]) {
    try {
      const m = await getMint(connection, mint, "confirmed", programId);
      return { decimals: m.decimals, programId: programId.toBase58() };
    } catch {
      /* try next */
    }
  }
  throw new Error("Unknown or unsupported mint");
}

/**
 * POST /api/gift/create
 * token: "SOL" | "USDC" | <mint>
 * decimals/programId optional for SPL (auto-resolved on-chain if omitted)
 */
export async function POST(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  if (await isRateLimited(ip)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    const body = (await req.json()) as {
      wallet?: string;
      amount?: number | string;
      token?: string;
      network?: string;
      message?: string;
      decimals?: number;
      programId?: string;
      symbol?: string;
    };

    if (!isPubkeyish(body.wallet)) {
      return NextResponse.json({ error: "Invalid wallet" }, { status: 400 });
    }

    const network = body.network === "devnet" ? "devnet" : "mainnet";
    const rawToken = (body.token || "SOL").trim();
    let token: GiftToken = rawToken === "sol" ? "SOL" : rawToken === "usdc" ? "USDC" : rawToken;

    if (!isNativeGiftToken(token) && token !== "USDC" && !isPubkeyish(token)) {
      return NextResponse.json({ error: "Invalid token mint" }, { status: 400 });
    }

    const amountUi =
      typeof body.amount === "string" ? Number(body.amount) : Number(body.amount);
    if (!Number.isFinite(amountUi) || amountUi <= 0) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }

    const rpc = rpcUrlFor(network);
    const connection = new Connection(rpc, "confirmed");

    let decimals = 9;
    let programId: string | undefined;
    let nftKind: GiftNftKind | undefined;
    let collectionAddress: string | null = null;
    let cnftProof: CnftTransferProof | null = null;

    if (isNativeGiftToken(token)) {
      token = "SOL";
      decimals = 9;
      if (amountUi < 0.001) {
        return NextResponse.json({ error: "Minimum 0.001 SOL" }, { status: 400 });
      }
      if (amountUi > 1000) {
        return NextResponse.json({ error: "Amount too large" }, { status: 400 });
      }
    } else if (isUsdcGiftToken(token, network) || token === "USDC") {
      token = "USDC";
      decimals = 6;
      if (amountUi < 0.01) {
        return NextResponse.json({ error: "Minimum 0.01 USDC" }, { status: 400 });
      }
      if (amountUi > 100_000) {
        return NextResponse.json({ error: "Amount too large" }, { status: 400 });
      }
    } else {
      let splMeta: { decimals: number; programId: string } | null = null;
      if (
        body.programId !== METAPLEX_CORE_PROGRAM_ID.toBase58() &&
        body.programId !== METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()
      ) {
        try {
          splMeta = await resolveMintMeta(connection, token);
        } catch {
          splMeta = null;
        }
      }

      if (splMeta) {
        decimals = splMeta.decimals;
        programId = splMeta.programId;
        if (
          typeof body.decimals === "number" &&
          body.decimals >= 0 &&
          body.decimals <= 12 &&
          body.decimals === splMeta.decimals
        ) {
          decimals = body.decimals;
        }
        if (body.programId && body.programId === splMeta.programId) {
          programId = body.programId;
        }
        if (amountUi > 1e15) {
          return NextResponse.json({ error: "Amount too large" }, { status: 400 });
        }
      } else {
        const core =
          body.programId !== METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()
            ? await resolveCoreAssetServer(connection, network, token)
            : null;
        if (core) {
          decimals = 0;
          programId = METAPLEX_CORE_PROGRAM_ID.toBase58();
          nftKind = "core";
          collectionAddress = core.collectionAddress;
        } else {
          const proof = await fetchCnftTransferProofServer(connection, network, token);
          if (!proof) {
            return NextResponse.json(
              { error: "Unknown or unsupported token / NFT asset" },
              { status: 400 },
            );
          }
          decimals = 0;
          programId = METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58();
          nftKind = "cnft";
          cnftProof = proof;
        }
      }
    }

    const amountBase =
      nftKind === "core" || nftKind === "cnft"
        ? 1
        : giftAmountToBase(amountUi, token, decimals);
    if (amountBase <= 0) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }

    const isNft =
      nftKind === "core" ||
      nftKind === "cnft" ||
      (!isNativeGiftToken(token) &&
        token !== "USDC" &&
        isNftTokenHolding({ decimals, amount: amountBase }));
    let isPnft = false;
    let ruleSet: string | null = null;
    if (isNft && !nftKind) {
      const pnftMeta = await inspectMintPnftMeta(connection, new PublicKey(token));
      if (pnftMeta?.isPnft) {
        isPnft = true;
        ruleSet = pnftMeta.ruleSet;
        nftKind = "pnft";
      }
    }

    const sender = new PublicKey(body.wallet);
    const { keypair: gift, secret } = createGiftKeypair();
    const ixs = buildGiftFundingInstructions(
      sender,
      gift.publicKey,
      amountBase,
      token,
      network,
      {
        decimals,
        programId,
        isPnft,
        ruleSet,
        nftKind,
        collectionAddress,
        cnftProof,
      }
    );

    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");

    // Build unsigned Solana v1 transaction (SIMD-0385, 4,096 B) alongside legacy for external wallets
    const v1 = buildV1Transaction({
      feePayer: sender,
      recentBlockhash: blockhash,
      instructions: ixs,
      config: {
        computeUnitLimit: isPnft
          ? 250_000
          : nftKind === "core" || nftKind === "cnft"
            ? 200_000
            : isNativeGiftToken(token)
              ? 50_000
              : 120_000,
        loadedAccountsDataSizeLimit: 4 * 1024 * 1024,
        priorityFeeLamports: 1_000,
      },
      signers: [],
      requireAllSignatures: false,
    });

    let legacyBase64: string | undefined;
    try {
      const tx = new Transaction().add(...ixs);
      tx.recentBlockhash = blockhash;
      tx.feePayer = sender;
      const serialized = tx.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });
      if (serialized.length <= 1232) {
        legacyBase64 = Buffer.from(serialized).toString("base64");
      }
    } catch {
      /* deep cNFT proofs without canopy use v1Transaction (4,096 B) */
    }

    const claimUrl = buildGiftUrl(
      secret,
      network,
      typeof body.message === "string" ? body.message : undefined,
      requestOrigin(req)
    );

    const isSpl = !isNativeGiftToken(token);

    return NextResponse.json({
      ok: true,
      transaction: legacyBase64 ?? v1.base64,
      v1Transaction: v1.base64,
      nftKind,
      giftPubkey: gift.publicKey.toBase58(),
      secret,
      claimUrl,
      amount: amountUi,
      amountLamports: amountBase,
      token,
      symbol: body.symbol || (token === "USDC" ? "USDC" : token === "SOL" ? "SOL" : undefined),
      decimals,
      programId,
      isNft,
      isPnft,
      network,
      blockhash,
      lastValidBlockHeight,
      fees: {
        claimFeeLamports: CLAIM_FEE_LAMPORTS,
        splFundLamports: isSpl
          ? nftKind === "core"
            ? CORE_GIFT_FUND_LAMPORTS
            : nftKind === "cnft"
              ? CNFT_GIFT_FUND_LAMPORTS
              : isPnft
                ? PNFT_GIFT_FUND_LAMPORTS
                : SPL_GIFT_FUND_LAMPORTS
          : 0,
      },
      register: {
        method: "POST",
        path: "/api/gift",
        body: {
          publicKey: gift.publicKey.toBase58(),
          sender: body.wallet,
          amountLamports: amountBase,
          network,
          token,
        },
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: redactRpcError(e) },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    name: "sol.new gift create",
    endpoint: "POST /api/gift/create",
    description:
      "Build an unsigned gift-funding transaction and a one-time claim secret. Secret is never stored server-side.",
    body: {
      wallet: "sender base58 pubkey",
      amount: "number (UI units)",
      token: "SOL | USDC | <mint> (optional, default SOL)",
      decimals: "optional for custom mint",
      programId: "optional Token program id",
      symbol: "optional display symbol",
      network: "mainnet | devnet (optional)",
      message: "optional claim note, max 80 chars",
    },
    flow: [
      "1. POST /api/gift/create → transaction + secret + claimUrl",
      "2. Sign transaction with sender wallet and send on-chain",
      "3. POST /api/gift with register body to index status",
      "4. Share claimUrl (secret in URL fragment)",
    ],
  });
}
