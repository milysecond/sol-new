/**
 * POST /api/curve/build — bonding-curve launch on Meteora DBC (sol.new partner config).
 *
 * Body: { owner, name, symbol, description, imageUrl, imageContentType, website, twitter, telegram, discord }
 *
 * Validates inputs, uploads the metadata JSON to Irys, claims a pre-ground NEW…
 * vanity mint when one is available, builds create-token + create-pool in one
 * tx with sol.new's sponsor (dev wallet) as fee + rent payer, simulates it,
 * and partial-signs as sponsor + mint. The creator pays 0 SOL: they only sign
 * as pool creator (never writable). The client verifies (verifyCurveTx) and
 * signs with the wallet. Never returns mint secrets; nothing is sent from here.
 *
 * Abuse limits: Turso-backed per-wallet total / per-IP day / global hour+day
 * reservations (CURVE_LIMITS, fail closed), plus the request rate limits below,
 * a sponsor balance floor and a simulated max-spend guard.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { sealCosignToken } from "@/lib/cosign-token";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { DEV_ALERT_LAMPORTS, DEV_MIN_LAMPORTS, devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { MintLimitError, attachMintTx, releaseMint, reserveMint } from "@/lib/create-token/limits";
import { IrysBalanceError, isIrysGatewayUrl, uploadToIrys } from "@/lib/create-token/irys";
import { DEFAULT_DECIMALS, DEFAULT_SUPPLY, buildMetadataJson, validateCreateInput } from "@/lib/create-token/token";
import { alertOncePerHour } from "@/lib/create-token/alerts";
import {
  VanityUnavailableError,
  markAnyVanityUsed,
  releaseAnyVanity,
  reserveCategoryVanity,
} from "@/lib/create-token/vanity";
import {
  CURVE_MAX_SPEND_LAMPORTS,
  CURVE_SPONSOR,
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
  const dev = loadDevWallet();
  if (!dev.publicKey.equals(CURVE_SPONSOR)) return fail("Launching is not configured yet", 503);
  if (dev.publicKey.equals(owner)) return fail("Connect a different wallet");
  const conn = new Connection(mainnetRpcUrl(), "confirmed");

  let devBalance: number;
  try {
    devBalance = await conn.getBalance(dev.publicKey, "confirmed");
  } catch {
    return fail("Network busy — try again in a moment", 503);
  }
  if (devBalance < DEV_ALERT_LAMPORTS) {
    void alertOncePerHour("create_dev_low", "/create + /curve dev wallet low", {
      wallet: dev.publicKey.toBase58(),
      sol: (devBalance / 1e9).toFixed(4),
    });
  }
  if (devBalance < DEV_MIN_LAMPORTS) {
    return fail("Free curve launches are paused while we top up. Try again soon.", 503);
  }

  let reservation: string;
  try {
    reservation = await reserveMint({ wallet: owner.toBase58(), ip, conn, kind: "curve" });
  } catch (e) {
    if (e instanceof MintLimitError) return fail(e.message, e.status);
    return fail("Free curve launches are temporarily unavailable", 503);
  }

  const config = DBC_PARTNER_CONFIG_MAINNET;
  let groundKey: string | null = null;
  try {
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

    // Optional pre-ground vanity style (same picker + pools as /create and /fair).
    // Users choose a category only, never a specific address. Random = fresh keypair.
    let mint: Keypair;
    if (typeof body.vanityMint === "string" && body.vanityMint.trim()) {
      throw new UserFacing("Pick an address style instead of a specific address.");
    }
    const vanityCategory = typeof body.vanityCategory === "string" ? body.vanityCategory.trim() : "";
    if (vanityCategory) {
      try {
        mint = await reserveCategoryVanity(vanityCategory, reservation, async (pk) => {
          const info = await conn.getAccountInfo(new PublicKey(pk), "confirmed");
          return info !== null;
        });
        groundKey = mint.publicKey.toBase58();
      } catch (e) {
        if (e instanceof VanityUnavailableError) throw new UserFacing(e.message);
        throw e;
      }
    } else {
      mint = Keypair.generate();
    }

    const { tx, pool, blockhash, lastValidBlockHeight } = await buildCurveLaunchTx({
      connection: conn,
      config,
      mint,
      creator: owner,
      payer: dev.publicKey,
      name: v.value.name,
      symbol: v.value.symbol,
      uri: metadataUri,
    });
    // Same check the client runs before signing.
    verifyCurveTx(tx, { user: owner, mint: mint.publicKey, pool, config, sponsor: dev.publicKey });

    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), {
      sigVerify: false,
      replaceRecentBlockhash: false,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [dev.publicKey.toBase58()] },
    });
    if (sim.value.err) throw new UserFacing("Could not prepare this launch. Check the details and try again.");
    const post = sim.value.accounts?.[0]?.lamports;
    const spend = typeof post === "number" ? devBalance - post : Number.POSITIVE_INFINITY;
    if (!(spend <= CURVE_MAX_SPEND_LAMPORTS)) throw new UserFacing("Could not prepare this launch. Try again.");

    const signFirst = Boolean(body.signFirst || body.walletKind === "external");
    let signature: string;
    let cosignToken: string | undefined;
    if (signFirst) {
      signature = bs58.encode(nacl.sign.detached(tx.serializeMessage(), dev.secretKey));
      cosignToken = await sealCosignToken({
        tx,
        userPubkey: owner.toBase58(),
        sponsorPubkey: dev.publicKey.toBase58(),
        ephemeralKeypairs: [mint],
      });
    } else {
      tx.partialSign(dev, mint);
      signature = bs58.encode(tx.signatures[0]!.signature!);
    }
    await attachMintTx(reservation, mint.publicKey.toBase58(), signature, "curve");
    if (groundKey) void markAnyVanityUsed(reservation, owner.toBase58()).catch(() => {});

    void notifyEvent(
      {
        kind: "curve_launch_built",
        emoji: "📈",
        title: "Curve launch: tx built · Type: Curve",
        fields: {
          name: v.value.name,
          symbol: v.value.symbol,
          mint: mint.publicKey.toBase58(),
          pool: pool.toBase58(),
          owner: `${owner.toBase58().slice(0, 4)}…${owner.toBase58().slice(-4)}`,
          sponsorSpendSol: (spend / 1e9).toFixed(5),
        },
      },
      { req },
    );

    return NextResponse.json({
      ok: true,
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      ...(cosignToken ? { cosignToken } : {}),
      mint: mint.publicKey.toBase58(),
      pool: pool.toBase58(),
      config: config.toBase58(),
      sponsor: dev.publicKey.toBase58(),
      signature,
      metadataUri,
      blockhash,
      lastValidBlockHeight,
      costLamports: 0,
      sponsoredLamports: spend,
      vanity: !!groundKey,
    });
  } catch (e) {
    await releaseAnyVanity(reservation);
    await releaseMint(reservation, "curve");
    if (!(e instanceof UserFacing)) console.error("curve/build error", e instanceof Error ? e.name : "error");
    return fail(e instanceof UserFacing ? e.message : "Could not prepare this launch. Try again.", 502);
  }
}
