import { NextRequest, NextResponse, after } from "next/server";
import { enforceLaunchBotCheckForRequest, LAUNCH_ACTIONS } from "@/lib/launch-bot-check";
import { BANNED_WALLET_ERROR, isWalletBannedFromLaunch } from "@/lib/launch-abuse";
import { notifyEvent, notifyTokenLaunch } from "@/lib/notify";
import { launchTypeLabel } from "@/lib/launch-type";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { rpcUrlFor } from "@/lib/rpc-server";
import { redactRpcError, sanitizeErrorMessage } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import {
  markAnyVanityUsed,
  releaseAnyVanity,
  reserveCategoryVanity,
  VanityUnavailableError,
} from "@/lib/create-token/vanity";
import {
  buildFairLaunchTransactions,
  parseFairClaimWindow,
  parseFairDepositWindow,
  parseFairQuote,
} from "@/lib/fair-launch";
import { sendAndConfirmV1Transaction } from "@/lib/solana-v1-tx";
import {
  FAIR_LAUNCH_FEE_MEMO,
  FAIR_LAUNCH_FEE_RECIPIENT,
  FAIR_LAUNCH_FEE_USD,
  fairLaunchFeeLamports,
  fetchFairFeeSolUsd,
} from "@/lib/fair-launch-fee";
import {
  consumeFairFeePayment,
  FairFeeError,
  releaseFairFeePayment,
  verifyAndReserveFairFeePayment,
} from "@/lib/fair-launch-fee-server";

export const runtime = "nodejs";

/** Minimum dev-wallet balance required to sponsor a Fair launch (~0.025–0.03 SOL rent). */
const FAIR_DEV_MIN_LAMPORTS = 35_000_000;

/** Pull program logs out of RPC / Simulation errors (redacted). */
async function extractSimulationLogs(e: unknown, connection: Connection): Promise<string[] | null> {
  try {
    const anyErr = e as { logs?: unknown; getLogs?: (c?: unknown) => Promise<string[]> };
    let logs: unknown = Array.isArray(anyErr?.logs) ? anyErr.logs : null;
    if (!logs && typeof anyErr?.getLogs === "function") {
      logs = await anyErr.getLogs(connection).catch(() => null);
    }
    if (!Array.isArray(logs)) return null;
    return logs.slice(-40).map((l) => sanitizeErrorMessage(String(l)));
  } catch {
    return null;
  }
}

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * GET /api/fair/launch?creator=<pubkey>&network=mainnet|devnet
 * Quote the $1 Fair launch fee and return an unsigned legacy payment transaction
 * (creator -> Fair fee treasury) for the creator's wallet to sign and send.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const network: "mainnet" | "devnet" = url.searchParams.get("network") === "devnet" ? "devnet" : "mainnet";
  const price = await fetchFairFeeSolUsd();
  const lamports = fairLaunchFeeLamports(price.solUsd);
  const base = {
    ok: true,
    feeUsd: FAIR_LAUNCH_FEE_USD,
    lamports,
    sol: lamports / 1e9,
    recipient: FAIR_LAUNCH_FEE_RECIPIENT,
    solUsd: price.solUsd,
    priceSource: price.source,
    network,
  };
  const creatorParam = url.searchParams.get("creator");
  if (!creatorParam) return NextResponse.json(base, { headers: { "Cache-Control": "no-store" } });

  let creator: PublicKey;
  try {
    creator = new PublicKey(creatorParam.trim());
    if (!PublicKey.isOnCurve(creator.toBytes())) throw new Error("off-curve");
  } catch {
    return fail("Invalid creator wallet.");
  }
  try {
    const { Transaction, TransactionInstruction, SystemProgram } = await import("@solana/web3.js");
    const connection = new Connection(rpcUrlFor(network), "confirmed");
    const [{ blockhash, lastValidBlockHeight }, balance] = await Promise.all([
      connection.getLatestBlockhash("confirmed"),
      connection.getBalance(creator, "confirmed"),
    ]);
    const tx = new Transaction({ feePayer: creator, recentBlockhash: blockhash }).add(
      SystemProgram.transfer({
        fromPubkey: creator,
        toPubkey: new PublicKey(FAIR_LAUNCH_FEE_RECIPIENT),
        lamports,
      }),
      new TransactionInstruction({
        keys: [{ pubkey: creator, isSigner: true, isWritable: false }],
        programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
        data: Buffer.from(FAIR_LAUNCH_FEE_MEMO, "utf8"),
      }),
    );
    return NextResponse.json(
      {
        ...base,
        transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
        blockhash,
        lastValidBlockHeight,
        balanceLamports: balance,
        sufficientBalance: balance >= lamports + 10_000,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return fail(redactRpcError(e, "Could not prepare the $1 fee payment."), 503);
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("Invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("Invalid JSON");
  }

  const name = String(body.name ?? "").trim();
  const symbol = String(body.symbol ?? "").trim().toUpperCase();
  const uri = String(body.uri ?? "").trim();
  const network: "mainnet" | "devnet" = body.network === "devnet" ? "devnet" : "mainnet";
  const vanityCategory =
    typeof body.vanityCategory === "string" && body.vanityCategory.trim()
      ? body.vanityCategory.trim()
      : null;

  if (!name || name.length > 32) return fail("Token name must be 1–32 characters.");
  if (!symbol || symbol.length > 10 || !/^[A-Z0-9]+$/.test(symbol)) {
    return fail("Ticker must be 1–10 letters or numbers.");
  }
  if (!uri || (!uri.startsWith("https://") && !uri.startsWith("http://")) || uri.length > 200) {
    return fail("Invalid metadata URI.");
  }

  // Quote currency: "SOL" (default) or "USDC" (or the matching mint pubkey).
  const quote = parseFairQuote(body.quoteMint ?? body.quote ?? null, network);
  if (!quote) return fail("Quote currency must be SOL or USDC.");

  let creatorPk: PublicKey;
  try {
    creatorPk = new PublicKey(String(body.creatorWallet ?? "").trim());
    if (!PublicKey.isOnCurve(creatorPk.toBytes())) throw new Error("off-curve");
  } catch {
    return fail("Connect a wallet to receive your 1% creator supply.");
  }

  // Bot check (Cloudflare Turnstile): Fair launches only from the sol.new web UI.
  {
    const botCheck = await enforceLaunchBotCheckForRequest(req, body, LAUNCH_ACTIONS.fair);
    if (botCheck) return botCheck;
  }

  // Launch-abuse guard: banned spam-ring wallets cannot launch at all.
  if (isWalletBannedFromLaunch(creatorPk.toBase58())) {
    return NextResponse.json({ ok: false, error: BANNED_WALLET_ERROR }, { status: 403 });
  }

  const minDepositSol =
    body.minDepositSol !== null && body.minDepositSol !== undefined && body.minDepositSol !== ""
      ? Number(body.minDepositSol)
      : null;
  const maxDepositSol =
    body.maxDepositSol !== null && body.maxDepositSol !== undefined && body.maxDepositSol !== ""
      ? Number(body.maxDepositSol)
      : null;

  if (minDepositSol !== null && (!Number.isFinite(minDepositSol) || minDepositSol <= 0)) {
    return fail(`Minimum deposit must be greater than 0 ${quote.symbol}.`);
  }
  if (maxDepositSol !== null && (!Number.isFinite(maxDepositSol) || maxDepositSol <= 0)) {
    return fail(`Maximum deposit must be greater than 0 ${quote.symbol}.`);
  }
  if (minDepositSol !== null && maxDepositSol !== null && minDepositSol > maxDepositSol) {
    return fail("Minimum deposit cannot exceed maximum deposit.");
  }

  // Timing: deposit window 10–69 min, claim window 1 hour–7 days (defaults 69 min / 7 days).
  const depositWindow = parseFairDepositWindow({
    depositWindowMins: body.depositWindowMins,
    depositWindowSecs: body.depositWindowSecs,
  });
  if (!depositWindow.ok) return fail(depositWindow.error);
  const claimWindow = parseFairClaimWindow({
    claimWindowSecs: body.claimWindowSecs,
    claimWindowHours: body.claimWindowHours,
  });
  if (!claimWindow.ok) return fail(claimWindow.error);

  if (!devWalletConfigured()) {
    return fail("Fair launch sponsorship is not configured yet.", 503);
  }

  // $1 Fair launch fee: required on every network. Reject unpaid requests before
  // touching the sponsor wallet, vanity keys, or rate-limit buckets.
  const feeSignatureRaw = body.feeSignature;
  if (typeof feeSignatureRaw !== "string" || !feeSignatureRaw.trim()) {
    return NextResponse.json(
      {
        ok: false,
        error: "Fair launch costs $1. Pay the $1 fee from your wallet to launch.",
        code: "fee_required",
        feeUsd: FAIR_LAUNCH_FEE_USD,
        feeRecipient: FAIR_LAUNCH_FEE_RECIPIENT,
      },
      { status: 402 },
    );
  }

  // Abuse protection — fail closed so dev wallet cannot be drained.
  const ip = clientIpFrom(req.headers);
  const walletKey = creatorPk.toBase58();
  try {
    const over = await hitRateLimits(
      network === "mainnet"
        ? [
            { key: `fair:launch:wallet:${walletKey}`, limit: 3, windowSec: 86_400 },
            { key: `fair:launch:ip:${ip}`, limit: 5, windowSec: 86_400 },
            { key: "fair:launch:global:day", limit: 60, windowSec: 86_400 },
          ]
        : [
            { key: `fair:launch:devnet:wallet:${walletKey}`, limit: 15, windowSec: 86_400 },
            { key: `fair:launch:devnet:ip:${ip}`, limit: 25, windowSec: 86_400 },
          ],
    );
    if (over) {
      return fail("Daily Fair launch limit reached. Try again later.", 429);
    }
  } catch {
    return fail("Launch rate limiter unavailable. Try again shortly.", 503);
  }

  const rpcUrl = rpcUrlFor(network);
  let devWallet: Keypair;
  try {
    devWallet = loadDevWallet();
  } catch (e) {
    return fail(redactRpcError(e, "Sponsor wallet unavailable."), 503);
  }

  const connection = new Connection(rpcUrl, "confirmed");

  // Verify the $1 payment on-chain (creator -> fee treasury, >= $1, recent) and
  // reserve its signature so one payment can never fund two launches.
  const feePrice = await fetchFairFeeSolUsd();
  let feeSignature: string;
  try {
    const reserved = await verifyAndReserveFairFeePayment({
      connection,
      signature: feeSignatureRaw,
      creator: walletKey,
      network,
      solUsd: feePrice.solUsd,
    });
    feeSignature = reserved.signature;
  } catch (e) {
    if (e instanceof FairFeeError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    }
    return fail("Could not verify the $1 fee payment.", 503);
  }

  // Check dev wallet balance before reserving vanity keys or building txs
  try {
    const bal = await connection.getBalance(devWallet.publicKey, "confirmed");
    if (bal < FAIR_DEV_MIN_LAMPORTS) {
      await releaseFairFeePayment(feeSignature);
      return fail(
        network === "devnet"
          ? "Sponsor wallet needs devnet SOL before sponsoring a launch."
          : "Sponsor wallet balance is low. Please try again shortly.",
        503,
      );
    }
  } catch (e) {
    await releaseFairFeePayment(feeSignature);
    return fail(redactRpcError(e, "Could not reach Solana RPC."), 503);
  }

  const reservationId = `fair-${crypto.randomUUID()}`;
  let vanityKeypair: Keypair | null = null;
  let setupLanded = false;

  try {
    if (vanityCategory) {
      const isUsedOnChain = async (pk: string): Promise<boolean> => {
        const info = await connection.getAccountInfo(new PublicKey(pk), "confirmed");
        return info !== null;
      };
      vanityKeypair = await reserveCategoryVanity(vanityCategory, reservationId, isUsedOnChain);
    }

    const { createUmiWithKeypair } = await import("@/lib/umi-passkey");
    const { createSignerFromKeypair } = await import("@metaplex-foundation/umi");
    const { fromWeb3JsKeypair } = await import("@metaplex-foundation/umi-web3js-adapters");
    const umi = await createUmiWithKeypair(rpcUrl, devWallet);
    const baseMintSigner = vanityKeypair
      ? createSignerFromKeypair(umi, fromWeb3JsKeypair(vanityKeypair))
      : undefined;

    const feePayer = devWallet.publicKey.toBase58();
    const built = await buildFairLaunchTransactions(umi, {
      name,
      symbol,
      uri,
      creatorWallet: walletKey,
      feeRecipient: feePayer,
      lpSettlementWallet: feePayer,
      minDepositSol,
      maxDepositSol,
      baseMint: baseMintSigner,
      quoteMint: quote.mint,
      network,
      depositWindowSecs: depositWindow.secs,
      claimWindowSecs: claimWindow.secs,
    });

    const signatures: string[] = [];

    // Atomic Solana v1 tx: initializeV2 + all 4 buckets + optional extensions + behaviors + finalizeV2
    signatures.push(
      await sendAndConfirmV1Transaction(
        rpcUrl,
        (recentBlockhash) =>
          built.buildSetupV1Tx({
            feePayer,
            recentBlockhash,
            signers: [devWallet],
          }),
        { label: "Launch & finalize pool" },
      ),
    );
    setupLanded = true;
    if (vanityKeypair) {
      await markAnyVanityUsed(reservationId, walletKey);
    }

    // Best-effort v1 tx: Deliver 2.5% creator supply (25M tokens) immediately to creator wallet
    let creatorClaimed = false;
    try {
      signatures.push(
        await sendAndConfirmV1Transaction(
          rpcUrl,
          (recentBlockhash) =>
            built.buildClaimCreatorV1Tx({
              feePayer,
              recentBlockhash,
              signers: [devWallet],
            }),
          {
            maxAttempts: 2,
            label: "Deliver creator 1%",
          },
        ),
      );
      creatorClaimed = true;
    } catch {
      // Non-fatal: creator can still claim their 2.5% (25M) on /fair/[mint]
      creatorClaimed = false;
    }

    // Best-effort: Telegram launch alerts (public channel + log), labelled "Type: Fair (SOL|USDC)".
    try {
      const fairMint = built.baseMint.publicKey.toString();
      const fairQuote = built.quoteSymbol;
      const fairCreatorClaimed = creatorClaimed;
      after(async () => {
        const { fetchMetadataImage } = await import("@/lib/fair-launches-db");
        const imageUrl = await fetchMetadataImage(uri).catch(() => null);
        await Promise.allSettled([
          notifyTokenLaunch({
            name,
            symbol,
            imageUrl,
            metadataUri: uri,
            mintAddress: fairMint,
            network,
            launchType: "fair",
            quoteSymbol: fairQuote,
          }),
          notifyEvent(
            {
              kind: "fair_launch",
              emoji: network === "devnet" ? "🟡" : "🟢",
              title: "Token launched · " + launchTypeLabel("fair", fairQuote) + " (" + (network === "devnet" ? "test" : "live") + ")",
              fields: {
                type: launchTypeLabel("fair", fairQuote),
                name,
                symbol,
                mint: fairMint,
                quote: fairQuote,
                creator: walletKey,
                creatorClaimed: fairCreatorClaimed ? "yes" : "no",
                network,
                page: "https://sol.new/fair/" + fairMint + (network === "devnet" ? "?cluster=devnet" : ""),
              },
            },
            { req },
          ),
        ]);
      });
    } catch (e) {
      console.error("fair/launch notify error", redactRpcError(e));
    }

    // Best-effort: record the confirmed launch for the /fair/launches directory.
    // A DB hiccup must never break a confirmed on-chain launch.
    try {
      const { upsertFairLaunch, fetchMetadataImage } = await import("@/lib/fair-launches-db");
      const createdAt = Math.floor(Date.now() / 1000);
      const startTime = Number.isFinite(built.depositStartTs) ? built.depositStartTs : null;
      const endTime = Number.isFinite(built.depositEndTs) ? built.depositEndTs : null;
      await upsertFairLaunch({
        mint: built.baseMint.publicKey.toString(),
        network,
        launchAccount: built.launchAccount,
        launchPoolBucket: built.launchPoolBucket,
        raydiumBucket: built.raydiumBucket ?? null,
        creatorBucket: built.unlockedCreatorBucket ?? null,
        creatorWallet: walletKey,
        name,
        symbol,
        imageUrl: await fetchMetadataImage(uri),
        startTime,
        endTime,
        createdAt,
        quoteMint: built.quoteMint,
        quoteSymbol: built.quoteSymbol,
      });
    } catch (e) {
      console.error("fair/launch record error", redactRpcError(e));
    }

    await consumeFairFeePayment(feeSignature, built.baseMint.publicKey.toString());

    return NextResponse.json({
      ok: true,
      network,
      mint: built.baseMint.publicKey.toString(),
      launchAccount: built.launchAccount,
      launchPoolBucket: built.launchPoolBucket,
      meteoraLpBucket: built.meteoraLpBucket,
      raydiumBucket: built.raydiumBucket,
      creatorBucket: built.unlockedCreatorBucket,
      creatorClaimed,
      quoteMint: built.quoteMint,
      quoteSymbol: built.quoteSymbol,
      depositWindowSecs: built.depositEndTs - built.depositStartTs,
      claimWindowSecs: built.claimEndTs - built.claimStartTs,
      signatures,
    });
  } catch (e) {
    if (vanityKeypair && !setupLanded) {
      await releaseAnyVanity(reservationId);
    }
    if (!setupLanded) {
      // Nothing landed: let the creator retry with the same $1 payment.
      await releaseFairFeePayment(feeSignature);
    }
    if (e instanceof VanityUnavailableError) {
      return fail(e.message, 409);
    }
    // Log the real failure server-side, including simulation logs, so a generic
    // client message ("The transaction failed simulation…") can be debugged.
    const simLogs = await extractSimulationLogs(e, connection);
    console.error(
      "fair/launch error",
      JSON.stringify({
        network,
        vanityCategory,
        mint: vanityKeypair?.publicKey.toBase58() ?? null,
        setupLanded,
        message: redactRpcError(e),
        logs: simLogs,
      }),
    );
    return fail(redactRpcError(e, "Failed to launch Fair pool."), 500);
  }
}
