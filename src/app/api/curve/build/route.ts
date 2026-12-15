/**
 * POST /api/curve/build — bonding-curve launch on Meteora DBC (sol.new partner config).
 *
 * Body: { owner, name, symbol, description, imageUrl, imageContentType, website, twitter, telegram, discord }
 *
 * Validates inputs, uploads the metadata JSON to Irys, claims a pre-ground NEW…
 * vanity mint when one is available, builds create-token + create-pool in one
 * tx with the creator as fee payer, simulates it, and partial-signs with the
 * mint only. The client verifies (verifyCurveTx) and signs with the wallet.
 * Never returns mint secrets; nothing is sent from here.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { IrysBalanceError, isIrysGatewayUrl, uploadToIrys } from "@/lib/create-token/irys";
import { DEFAULT_DECIMALS, DEFAULT_SUPPLY, buildMetadataJson, validateCreateInput } from "@/lib/create-token/token";
import { alertOncePerHour } from "@/lib/create-token/alerts";
import { claimGroundKey, initDb, markGroundKeyUsed } from "@/lib/db";
import {
  CURVE_MAX_SPEND_LAMPORTS,
  CURVE_MIN_BALANCE_LAMPORTS,
  DBC_PARTNER_CONFIG_MAINNET,
  verifyCurveTx,
} from "@/lib/curve-launch";
import { buildCurveLaunchTx } from "@/lib/curve-launch-server";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

class UserFacing extends Error {}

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
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Invalid JSON");

  let owner: PublicKey;
  try {
    owner = new PublicKey(String(body.owner ?? ""));
    if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error("off curve");
  } catch {
    return fail("Connect a wallet first");
  }

  // Curve tokens are fixed by the config: 1B supply, 6 decimals, immutable metadata.
  const v = validateCreateInput({ ...body, supply: DEFAULT_SUPPLY, decimals: DEFAULT_DECIMALS });
  if (!v.ok) return fail(v.error);
  if (!isIrysGatewayUrl(v.value.imageUrl)) return fail("Upload a token image first");
  const imageType = IMAGE_TYPES.has(String(body.imageContentType)) ? String(body.imageContentType) : "image/png";

  const ip = clientIpFrom(req.headers);
  const limited = await enforceRateLimits(
    [
      { key: `curve:build:ip:${ip}`, limit: 10, windowSec: 3600 },
      { key: `curve:build:ip:${ip}`, limit: 30, windowSec: 86_400 },
      { key: `curve:build:wallet:${owner.toBase58()}`, limit: 20, windowSec: 86_400 },
      { key: "curve:build:global", limit: 500, windowSec: 86_400 },
    ],
    { failClosed: true, message: "Too many launches from here. Try again later." },
  );
  if (limited) return limited;

  if (!devWalletConfigured()) return fail("Launching is not configured yet", 503);
  const conn = new Connection(mainnetRpcUrl(), "confirmed");

  let balance: number;
  try {
    balance = await conn.getBalance(owner, "confirmed");
  } catch {
    return fail("Network busy — try again in a moment", 503);
  }
  if (balance < CURVE_MIN_BALANCE_LAMPORTS) {
    return fail(
      `You need about ${(CURVE_MIN_BALANCE_LAMPORTS / 1e9).toFixed(2)} SOL to launch on a curve. Your balance is ${(balance / 1e9).toFixed(4)} SOL.`,
    );
  }

  const config = DBC_PARTNER_CONFIG_MAINNET;
  let groundKey: string | null = null;
  try {
    const dev = loadDevWallet();
    const meta = buildMetadataJson(v.value, imageType);
    let metadataUri: string;
    try {
      ({ url: metadataUri } = await uploadToIrys(new TextEncoder().encode(JSON.stringify(meta)), "application/json", dev.secretKey));
    } catch (e) {
      if (e instanceof IrysBalanceError) {
        void alertOncePerHour("create_irys_empty", "Irys balance empty — /curve uploads failing", { wallet: dev.publicKey.toBase58() });
        throw new UserFacing("Token storage is being topped up. Try again shortly.");
      }
      throw new UserFacing("Metadata upload failed. Try again.");
    }

    // Pre-ground NEW… vanity mint when the pool has one (random otherwise).
    let mint: Keypair = Keypair.generate();
    try {
      await initDb().catch(() => {});
      const g = await claimGroundKey("NEW");
      if (g) {
        const kp = Keypair.fromSecretKey(bs58.decode(g.secretKey));
        const taken = await conn.getAccountInfo(kp.publicKey, "confirmed");
        if (!taken) {
          mint = kp;
          groundKey = kp.publicKey.toBase58();
        }
      }
    } catch {
      /* random mint */
    }

    const { tx, pool, blockhash, lastValidBlockHeight } = await buildCurveLaunchTx({
      connection: conn,
      config,
      mint,
      creator: owner,
      name: v.value.name,
      symbol: v.value.symbol,
      uri: metadataUri,
    });
    // Same check the client runs before signing.
    verifyCurveTx(tx, { user: owner, mint: mint.publicKey, pool, config });

    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), {
      sigVerify: false,
      replaceRecentBlockhash: false,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [owner.toBase58()] },
    });
    if (sim.value.err) throw new UserFacing("Could not prepare this launch. Check your SOL balance and try again.");
    const post = sim.value.accounts?.[0]?.lamports;
    const spend = typeof post === "number" ? balance - post : Number.POSITIVE_INFINITY;
    if (!(spend <= CURVE_MAX_SPEND_LAMPORTS)) throw new UserFacing("Could not prepare this launch. Try again.");

    tx.partialSign(mint);
    if (groundKey) void markGroundKeyUsed(groundKey, owner.toBase58()).catch(() => {});

    void notifyEvent(
      {
        kind: "curve_launch_built",
        emoji: "📈",
        title: "Curve launch: tx built",
        fields: {
          name: v.value.name,
          symbol: v.value.symbol,
          mint: mint.publicKey.toBase58(),
          pool: pool.toBase58(),
          owner: `${owner.toBase58().slice(0, 4)}…${owner.toBase58().slice(-4)}`,
          costSol: (spend / 1e9).toFixed(5),
        },
      },
      { req },
    );

    return NextResponse.json({
      ok: true,
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      mint: mint.publicKey.toBase58(),
      pool: pool.toBase58(),
      config: config.toBase58(),
      metadataUri,
      blockhash,
      lastValidBlockHeight,
      costLamports: spend,
      vanity: !!groundKey,
    });
  } catch (e) {
    if (!(e instanceof UserFacing)) console.error("curve/build error", e instanceof Error ? e.name : "error");
    return fail(e instanceof UserFacing ? e.message : "Could not prepare this launch. Try again.", 502);
  }
}
