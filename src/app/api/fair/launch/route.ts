import { NextRequest, NextResponse } from "next/server";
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
import { buildFairLaunchTransactions } from "@/lib/fair-launch";

export const runtime = "nodejs";

/** Minimum dev-wallet balance required to sponsor a Fair launch (~0.025–0.03 SOL rent). */
const FAIR_DEV_MIN_LAMPORTS = 35_000_000;


const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Send & confirm a Umi TransactionBuilder over pure HTTP JSON-RPC.
 * Avoids Umi/web3.js WebSocket signatureSubscribe, which stalls inside
 * Cloudflare Workers and causes false "block height exceeded" timeouts even
 * after a transaction has already landed.
 */
async function sendAndConfirmHttp(
  umi: Awaited<ReturnType<typeof import("@/lib/umi-passkey")["createUmiWithKeypair"]>>,
  connection: Connection,
  builder: import("@metaplex-foundation/umi").TransactionBuilder,
  opts?: { maxAttempts?: number; label?: string },
): Promise<string> {
  const maxAttempts = opts?.maxAttempts ?? 3;
  const label = opts?.label ?? "Transaction";
  let lastErr: Error = new Error(`${label} failed to confirm`);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const bh = await connection.getLatestBlockhash("confirmed");
    const signedTx = await builder
      .setBlockhash({ blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight })
      .buildAndSign(umi);
    const raw = umi.transactions.serialize(signedTx);

    const sig = await connection.sendRawTransaction(raw, {
      skipPreflight: false,
      maxRetries: 0,
      preflightCommitment: "confirmed",
    });

    const deadlineMs = Date.now() + 35_000;
    let poll = 0;

    while (Date.now() < deadlineMs) {
      await sleep(750);
      poll++;

      try {
        const stRes = await connection.getSignatureStatuses([sig], {
          searchTransactionHistory: false,
        });
        const st = stRes.value[0];
        if (st) {
          if (st.err) {
            throw new Error(`${label} failed on-chain: ${JSON.stringify(st.err)}`);
          }
          if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
            return sig;
          }
        }
      } catch (e) {
        if (e instanceof Error && e.message.includes("failed on-chain")) throw e;
      }

      // Rebroadcast every ~2.25s while waiting
      if (poll % 3 === 0) {
        await connection
          .sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 })
          .catch(() => {});
      }

      // Check block height expiry every ~4.5s
      if (poll % 6 === 0) {
        const currentHeight = await connection.getBlockHeight("confirmed").catch(() => 0);
        if (currentHeight > bh.lastValidBlockHeight) {
          break;
        }
      }
    }

    // Final history check before retrying so we never double-send a landed tx
    const finalCheck = await connection
      .getSignatureStatuses([sig], { searchTransactionHistory: true })
      .catch(() => null);
    const finalSt = finalCheck?.value?.[0];
    if (finalSt) {
      if (finalSt.err) {
        throw new Error(`${label} failed on-chain: ${JSON.stringify(finalSt.err)}`);
      }
      if (finalSt.confirmationStatus === "confirmed" || finalSt.confirmationStatus === "finalized") {
        return sig;
      }
    }

    lastErr = new Error(`${label} expired before confirmation (attempt ${attempt}/${maxAttempts})`);
  }

  throw lastErr;
}

/** Pull program logs out of web3.js SendTransactionError / Simulation errors (redacted). */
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

  let creatorPk: PublicKey;
  try {
    creatorPk = new PublicKey(String(body.creatorWallet ?? "").trim());
    if (!PublicKey.isOnCurve(creatorPk.toBytes())) throw new Error("off-curve");
  } catch {
    return fail("Connect a wallet to receive your 1% creator supply.");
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
    return fail("Minimum deposit must be greater than 0 SOL.");
  }
  if (maxDepositSol !== null && (!Number.isFinite(maxDepositSol) || maxDepositSol <= 0)) {
    return fail("Maximum deposit must be greater than 0 SOL.");
  }
  if (minDepositSol !== null && maxDepositSol !== null && minDepositSol > maxDepositSol) {
    return fail("Minimum deposit cannot exceed maximum deposit.");
  }

  if (!devWalletConfigured()) {
    return fail("Fair launch sponsorship is not configured yet.", 503);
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
      return fail("Daily free Fair launch limit reached. Try again later.", 429);
    }
  } catch {
    return fail("Launch rate limiter unavailable. Try again shortly.", 503);
  }

  const devWallet = loadDevWallet();
  const rpcUrl = rpcUrlFor(network);
  const connection = new Connection(rpcUrl, "confirmed");

  // Check dev wallet balance before reserving vanity keys or building txs
  try {
    const bal = await connection.getBalance(devWallet.publicKey, "confirmed");
    if (bal < FAIR_DEV_MIN_LAMPORTS) {
      return fail(
        network === "devnet"
          ? "Sponsor wallet needs devnet SOL before sponsoring a launch."
          : "Sponsor wallet balance is low. Please try again shortly.",
        503,
      );
    }
  } catch (e) {
    return fail(redactRpcError(e, "Could not reach Solana RPC."), 503);
  }

  const reservationId = `fair-${crypto.randomUUID()}`;
  let vanityKeypair: Keypair | null = null;
  let tx1Landed = false;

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

    const built = await buildFairLaunchTransactions(umi, {
      name,
      symbol,
      uri,
      creatorWallet: walletKey,
      feeRecipient: devWallet.publicKey.toBase58(),
      minDepositSol,
      maxDepositSol,
      baseMint: baseMintSigner,
    });

    const signatures: string[] = [];

    // Tx 1: Initialize mint + launch account
    signatures.push(
      await sendAndConfirmHttp(umi, connection, built.tx1Init, { label: "Init launch" }),
    );
    tx1Landed = true;
    if (vanityKeypair) {
      await markAnyVanityUsed(reservationId, walletKey);
    }

    // Tx 2: Fee bucket (idx 0) + Creator 1% bucket (idx 3) + Raydium LP bucket (idx 1)
    signatures.push(
      await sendAndConfirmHttp(umi, connection, built.tx2Buckets, { label: "Configure buckets" }),
    );

    // Tx 3: 69-min launch pool (idx 2, 84%) + extensions + 95/5 behaviors + finalize
    signatures.push(
      await sendAndConfirmHttp(umi, connection, built.tx3PoolAndFinalize, { label: "Finalize pool" }),
    );

    // Tx 4 (best-effort): Deliver 1% creator supply (10M tokens) immediately to creator wallet
    let creatorClaimed = false;
    try {
      signatures.push(
        await sendAndConfirmHttp(umi, connection, built.tx4ClaimCreator, {
          maxAttempts: 2,
          label: "Deliver creator 1%",
        }),
      );
      creatorClaimed = true;
    } catch {
      // Non-fatal: creator can still claim their 1% (10M) on /fair/[mint]
      creatorClaimed = false;
    }

    return NextResponse.json({
      ok: true,
      network,
      mint: built.baseMint.publicKey.toString(),
      launchAccount: built.launchAccount,
      launchPoolBucket: built.launchPoolBucket,
      raydiumBucket: built.raydiumBucket,
      creatorBucket: built.unlockedCreatorBucket,
      creatorClaimed,
      signatures,
    });
  } catch (e) {
    if (vanityKeypair && !tx1Landed) {
      await releaseAnyVanity(reservationId);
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
        tx1Landed,
        message: redactRpcError(e),
        logs: simLogs,
      }),
    );
    return fail(redactRpcError(e, "Failed to launch Fair pool."), 500);
  }
}
