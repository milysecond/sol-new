import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getMint,
} from "@solana/spl-token";
import { rpcUrlFor } from "@/lib/rpc-server";
import {
  buildGiftFundingInstructions,
  giftAmountToBase,
  isNativeGiftToken,
  isUsdcGiftToken,
  type GiftToken,
} from "@/lib/gift-link";
import { usdcMint } from "@/lib/usdc";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";
import {
  buildMemoInstruction,
  buildXGiftFundingV1Tx,
  normalizeXHandle,
  parseExpirySec,
  xGiftFundMemo,
} from "@/lib/x-gifts";
import {
  encryptEscrowSeed,
  escrowKeyConfigured,
  randomUrlSafeId,
} from "@/lib/x-gifts-crypto";
import { insertXGift } from "@/lib/x-gifts-db";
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
import type { Network } from "@/lib/network";

export const dynamic = "force-dynamic";

function isValidPubkey(s: unknown): s is string {
  if (typeof s !== "string" || s.length < 32 || s.length > 64) return false;
  try {
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

async function resolveMintMeta(
  connection: Connection,
  mintStr: string,
): Promise<{ decimals: number; programId: string }> {
  const mint = new PublicKey(mintStr);
  for (const programId of [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID]) {
    try {
      const info = await getMint(connection, mint, "confirmed", programId);
      return { decimals: info.decimals, programId: programId.toBase58() };
    } catch {
      /* try next */
    }
  }
  throw new Error("Could not resolve SPL token mint on-chain");
}

function requestOrigin(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || "https";
  if (host) return `${proto}://${host}`;
  return "https://sol.new";
}

export async function POST(req: NextRequest) {
  if (!escrowKeyConfigured()) {
    return NextResponse.json(
      { ok: false, error: "X gift escrow is not configured on this server" },
      { status: 503 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const recipientHandle = normalizeXHandle(body.recipientHandle ?? body.handle);
  if (!recipientHandle) {
    return NextResponse.json(
      { ok: false, error: "Enter a valid X handle (1–15 letters, numbers, or underscores)" },
      { status: 400 },
    );
  }

  const expiryParsed = parseExpirySec(body.expirySec ?? body.expiresInSec);
  if (!expiryParsed.ok) {
    return NextResponse.json({ ok: false, error: expiryParsed.error }, { status: 400 });
  }

  const sender = typeof body.sender === "string" ? body.sender.trim() : typeof body.wallet === "string" ? body.wallet.trim() : "";
  if (!isValidPubkey(sender)) {
    return NextResponse.json({ ok: false, error: "Valid sender wallet address required" }, { status: 400 });
  }

  // Wallet-signature auth (proves sender owns the wallet)
  const proof = walletAuthFromRequest(req.headers, body);
  const auth = verifyWalletAuth({
    action: "x-gift-create",
    resource: recipientHandle,
    proof,
    expectedWallet: sender,
  });
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  // Rate limit by IP and sender wallet
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([
      { key: `x-gift-create:ip:${ip}`, limit: 20, windowSec: 60 },
      { key: `x-gift-create:wallet:${sender}`, limit: 15, windowSec: 60 },
    ]);
    if (over) {
      return NextResponse.json(
        { ok: false, error: "Too many gifts created — wait a minute and try again" },
        { status: 429 },
      );
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Rate limit store unavailable — try again shortly" },
      { status: 503 },
    );
  }

  const network: Network = body.network === "devnet" ? "devnet" : "mainnet";
  const tokenRaw = typeof body.token === "string" && body.token.trim() ? body.token.trim() : "SOL";
  const amountUi = Number(body.amount);
  if (!Number.isFinite(amountUi) || amountUi <= 0) {
    return NextResponse.json({ ok: false, error: "Gift amount must be greater than 0" }, { status: 400 });
  }

  const message =
    typeof body.message === "string" && body.message.trim()
      ? body.message.trim().slice(0, 140)
      : null;

  try {
    const rpc = rpcUrlFor(network);
    const connection = new Connection(rpc, "confirmed");

    let token: GiftToken = tokenRaw;
    let mint: string | null = null;
    let decimals = 9;
    let programId: string | null = null;
    let nftKind: GiftNftKind | undefined;
    let collectionAddress: string | null = null;
    let cnftProof: CnftTransferProof | null = null;
    const requestedProgramId =
      typeof body.programId === "string" ? body.programId.trim() : "";

    if (isNativeGiftToken(tokenRaw)) {
      token = "SOL";
      mint = null;
      decimals = 9;
      programId = null;
    } else if (isUsdcGiftToken(tokenRaw, network)) {
      token = "USDC";
      mint = usdcMint(network).toBase58();
      decimals = 6;
      programId = TOKEN_PROGRAM_ID.toBase58();
    } else {
      if (!isValidPubkey(tokenRaw)) {
        return NextResponse.json({ ok: false, error: "Invalid token mint address" }, { status: 400 });
      }
      let splMeta: { decimals: number; programId: string } | null = null;
      if (
        requestedProgramId !== METAPLEX_CORE_PROGRAM_ID.toBase58() &&
        requestedProgramId !== METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()
      ) {
        try {
          splMeta = await resolveMintMeta(connection, tokenRaw);
        } catch {
          splMeta = null;
        }
      }

      if (splMeta) {
        token = typeof body.symbol === "string" && body.symbol.trim() ? body.symbol.trim().slice(0, 16) : tokenRaw;
        mint = tokenRaw;
        decimals = splMeta.decimals;
        programId = splMeta.programId;
      } else {
        const core =
          requestedProgramId !== METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()
            ? await resolveCoreAssetServer(connection, network, tokenRaw)
            : null;
        if (core) {
          token = typeof body.symbol === "string" && body.symbol.trim() ? body.symbol.trim().slice(0, 16) : core.name.slice(0, 16);
          mint = tokenRaw;
          decimals = 0;
          programId = METAPLEX_CORE_PROGRAM_ID.toBase58();
          nftKind = "core";
          collectionAddress = core.collectionAddress;
        } else {
          const proof = await fetchCnftTransferProofServer(connection, network, tokenRaw);
          if (!proof) {
            return NextResponse.json(
              { ok: false, error: "Could not resolve token, Core NFT, or cNFT asset" },
              { status: 400 },
            );
          }
          token = typeof body.symbol === "string" && body.symbol.trim() ? body.symbol.trim().slice(0, 16) : "cNFT";
          mint = tokenRaw;
          decimals = 0;
          programId = METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58();
          nftKind = "cnft";
          cnftProof = proof;
        }
      }
    }

    const amountBaseNum =
      nftKind === "core" || nftKind === "cnft"
        ? 1
        : giftAmountToBase(
            amountUi,
            mint ? mint : token,
            decimals,
          );
    if (!Number.isFinite(amountBaseNum) || amountBaseNum <= 0) {
      return NextResponse.json({ ok: false, error: "Amount is too small" }, { status: 400 });
    }
    const amountBase = BigInt(Math.round(amountBaseNum));

    let isPnft = false;
    let ruleSet: string | null = null;
    if (mint && !nftKind && isNftTokenHolding({ decimals, amount: amountBase })) {
      const pnftMeta = await inspectMintPnftMeta(connection, new PublicKey(mint));
      if (pnftMeta?.isPnft) {
        isPnft = true;
        ruleSet = pnftMeta.ruleSet;
        nftKind = "pnft";
      }
    }

    // Create fresh escrow keypair and encrypt 32-byte seed with giftId as AAD
    const id = randomUrlSafeId(10);
    const seed = new Uint8Array(32);
    crypto.getRandomValues(seed);
    const giftKeypair = Keypair.fromSeed(seed);
    const giftPubkey = giftKeypair.publicKey.toBase58();
    const { encSeed, encIv } = await encryptEscrowSeed(seed, id);

    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = nowSec + expiryParsed.value;

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");

    // Build unsigned Solana v1 transaction (default on sol.new)
    const giftTokenArg: GiftToken = isNativeGiftToken(token)
      ? "SOL"
      : token === "USDC"
        ? "USDC"
        : (mint as string);

    const v1Tx = buildXGiftFundingV1Tx({
      giftId: id,
      recipientHandle,
      sender: new PublicKey(sender),
      giftPubkey: giftKeypair.publicKey,
      amountBase,
      token: giftTokenArg,
      network,
      decimals,
      programId: programId ?? undefined,
      isPnft,
      ruleSet,
      nftKind,
      collectionAddress,
      cnftProof,
      recentBlockhash: blockhash,
    });

    // Also provide legacy Transaction base64 for external wallets (Phantom/Solflare)
    // that do not yet parse Solana v1 wire format.
    let legacyTx: string | undefined;
    try {
      const legacyIxs = buildGiftFundingInstructions(
        new PublicKey(sender),
        giftKeypair.publicKey,
        amountBase,
        giftTokenArg,
        network,
        {
          decimals,
          programId: programId ?? undefined,
          isPnft,
          ruleSet,
          nftKind,
          collectionAddress,
          cnftProof,
        },
      );
      legacyIxs.push(buildMemoInstruction(xGiftFundMemo(id, recipientHandle)));
      const legacy = new Transaction({
        feePayer: new PublicKey(sender),
        recentBlockhash: blockhash,
      }).add(...legacyIxs);
      const ser = legacy.serialize({ requireAllSignatures: false, verifySignatures: false });
      if (ser.length <= 1232) {
        legacyTx = ser.toString("base64");
      }
    } catch {
      /* deep cNFT proof exceeds legacy 1232 B limit — use Solana v1 tx */
    }

    await insertXGift({
      id,
      giftPubkey,
      encSeed,
      encIv,
      sender,
      recipientHandle,
      token,
      mint,
      decimals,
      programId,
      amountBase: amountBase.toString(),
      message,
      network,
      expiresAt,
      createdAt: nowSec,
    });

    const origin = requestOrigin(req);
    return NextResponse.json({
      ok: true,
      id,
      giftPubkey,
      recipientHandle,
      expiresAt,
      tx: v1Tx.base64,
      legacyTx,
      blockhash,
      lastValidBlockHeight,
      claimUrl: `${origin}/gift/x/${id}`,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: redactRpcError(e, "Failed to create X gift") },
      { status: 500 },
    );
  }
}
