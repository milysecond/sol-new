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
import { NextRequest, NextResponse, after } from "next/server";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { sealCosignToken } from "@/lib/cosign-token";
import { mainnetFailoverConnection } from "@/lib/rpc-server";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { saveCurveLaunchRecord } from "@/lib/curve-launch-records";
import { enforceLaunchBotCheck, LAUNCH_ACTIONS } from "@/lib/launch-bot-check";
import { DEV_ALERT_LAMPORTS, DEV_MIN_LAMPORTS, devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { MintLimitError, attachMintTx, countSponsoredFreeToday, releaseMint, reserveMint } from "@/lib/create-token/limits";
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
  CURVE_SELF_FUNDED_RENT_LAMPORTS,
  computeShortfall,
  curveSelfFundedRequired,
  decideSelfFunded,
  fundingModeFor,
  insufficientSolPayload,
  sponsorBelowFloor,
  dailyFreeLimitReached,
  freeDailyQuota,
  type SelfFundedReason,
} from "@/lib/self-funded-launch";
import {
  BANNED_WALLET_ERROR,
  anyWalletBannedFromLaunch,
  isCountrySelfFundedOnly,
} from "@/lib/launch-abuse";
import {
  CURVE_MAX_SPEND_LAMPORTS,
  CURVE_SPONSOR,
  DBC_PARTNER_CONFIG_MAINNET,
  verifyCurveTx,
} from "@/lib/curve-launch";
import { buildCurveLaunchTx } from "@/lib/curve-launch-server";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

class UserFacing extends Error {}

/** 402 shortfall for a self-funded launch, set inside the build and returned after cleanup. */
class ShortfallError extends Error {
  constructor(readonly payload: ReturnType<typeof insufficientSolPayload>) {
    super(payload.error);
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
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Invalid JSON");

  let owner: PublicKey;
  try {
    owner = new PublicKey(String(body.owner ?? ""));
    if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error("off curve");
  } catch {
    return fail("Connect a wallet first");
  }

  // Launch-abuse guard: banned spam-ring wallets cannot launch at all.
  if (anyWalletBannedFromLaunch(owner.toBase58(), body.creator, body.wallet, body.payer)) {
    return NextResponse.json({ ok: false, error: BANNED_WALLET_ERROR }, { status: 403 });
  }
  // Regions with free launches disabled (e.g. Indonesia) are always self-funded.
  const regionSelfFundedOnly = isCountrySelfFundedOnly(req);

  // Bot check (Cloudflare Turnstile) for every Curve launch, sponsored or
  // self-funded, so launches only come from the sol.new web UI. Checked before
  // quota reservations so rejected requests don't use up launch slots.
  {
    const botCheck = await enforceLaunchBotCheck(body, clientIpFrom(req.headers), LAUNCH_ACTIONS.curve);
    if (botCheck) return botCheck;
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
  const conn = mainnetFailoverConnection();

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
  // Reserve floor reached: don't block — fall back to the creator paying rent (self-funded).
  let selfFunded = regionSelfFundedOnly || decideSelfFunded(devBalance, body.selfFunded, DEV_MIN_LAMPORTS);
  let selfFundedReason: SelfFundedReason | null = regionSelfFundedOnly
    ? "region"
    : selfFunded
      ? sponsorBelowFloor(devBalance, DEV_MIN_LAMPORTS)
        ? "low_balance"
        : null
      : null;
  let ownerBalance = 0;
  const loadOwnerBalance = async (): Promise<boolean> => {
    try {
      ownerBalance = await conn.getBalance(owner, "confirmed");
      return true;
    } catch {
      return false;
    }
  };
  if (selfFunded) {
    if (!(await loadOwnerBalance())) return fail("Network busy — try again in a moment", 503);
    const short = computeShortfall(curveSelfFundedRequired(), ownerBalance);
    if (short) return NextResponse.json(insufficientSolPayload("curve", short), { status: 402 });
  }

  let reservation: string;
  try {
    const reserved = await reserveMint({ wallet: owner.toBase58(), ip, conn, kind: "curve", selfFunded });
    reservation = reserved.id;
    if (reserved.dailyLimitReached && !selfFunded) {
      // Today's 24 free launches (Curve + Flat, UTC day) are used: fall back to user-pays-rent.
      selfFunded = true;
      selfFundedReason = "daily_limit";
    }
  } catch (e) {
    if (e instanceof MintLimitError) return fail(e.message, e.status);
    return fail("Free curve launches are temporarily unavailable", 503);
  }
  if (selfFundedReason === "daily_limit") {
    const release = async () => {
      await releaseMint(reservation, "curve");
    };
    if (!(await loadOwnerBalance())) {
      await release();
      return fail("Network busy — try again in a moment", 503);
    }
    const short = computeShortfall(curveSelfFundedRequired(), ownerBalance);
    if (short) {
      await release();
      return NextResponse.json({ ...insufficientSolPayload("curve", short), selfFundedReason }, { status: 402 });
    }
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
      payer: selfFunded ? owner : dev.publicKey,
      name: v.value.name,
      symbol: v.value.symbol,
      uri: metadataUri,
    });
    // Same check the client runs before signing.
    verifyCurveTx(tx, { user: owner, mint: mint.publicKey, pool, config, sponsor: dev.publicKey, selfFunded });

    const rentPayer = selfFunded ? owner : dev.publicKey;
    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), {
      sigVerify: false,
      replaceRecentBlockhash: false,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [rentPayer.toBase58(), dev.publicKey.toBase58()] },
    });
    if (sim.value.err) {
      if (selfFunded) {
        const logs = (sim.value.logs ?? []).join("\n");
        if (/insufficient (lamports|funds)|no record of a prior credit/i.test(logs)) {
          throw new ShortfallError(
            insufficientSolPayload("curve", computeShortfall(curveSelfFundedRequired(), ownerBalance) ?? {
              requiredLamports: curveSelfFundedRequired(),
              currentLamports: ownerBalance,
              shortfallLamports: 0,
            }),
          );
        }
      }
      throw new UserFacing("Could not prepare this launch. Check the details and try again.");
    }
    const post = sim.value.accounts?.[0]?.lamports;
    const payerBefore = selfFunded ? ownerBalance : devBalance;
    let spend = typeof post === "number" ? payerBefore - post : Number.POSITIVE_INFINITY;
    if (selfFunded) {
      // devWk must spend nothing on a self-funded launch.
      const devPost = sim.value.accounts?.[1]?.lamports;
      const devSpend = typeof devPost === "number" ? devBalance - devPost : Number.POSITIVE_INFINITY;
      if (!(devSpend <= 0)) throw new UserFacing("Could not prepare this launch. Try again.");
      if (!Number.isFinite(spend) || spend <= 0) spend = CURVE_SELF_FUNDED_RENT_LAMPORTS;
      const short = computeShortfall(spend + 100_000, ownerBalance);
      if (short) throw new ShortfallError(insufficientSolPayload("curve", short));
    }
    if (!(spend <= CURVE_MAX_SPEND_LAMPORTS)) throw new UserFacing("Could not prepare this launch. Try again.");

    const signFirst = Boolean(body.signFirst || body.walletKind === "external");
    let signature: string;
    let cosignToken: string | undefined;
    if (selfFunded) {
      // devWk is not a signer and spends nothing; only the ephemeral mint key co-signs.
      if (signFirst) {
        cosignToken = await sealCosignToken({
          tx,
          userPubkey: owner.toBase58(),
          ephemeralKeypairs: [mint],
        });
      } else {
        tx.partialSign(mint);
      }
      // Fee payer is the creator, whose signature isn't known until they sign.
      // Limits settle this row by checking whether the mint landed on-chain.
      signature = "";
    } else if (signFirst) {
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

    // Server-side metadata so the launch can be recorded + announced without
    // the browser callback (cron reconciliation).
    try {
      await saveCurveLaunchRecord({
        mint: mint.publicKey.toBase58(),
        wallet: owner.toBase58(),
        name: v.value.name,
        symbol: v.value.symbol,
        description: v.value.description,
        imageUrl: v.value.imageUrl,
        metadataUri,
        signature,
        selfFunded,
        source: "web",
      });
    } catch (e) {
      console.error("[curve/build] launch record failed", e instanceof Error ? e.message : "error");
    }

    after(async () => {
      await notifyEvent(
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
    });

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
      costLamports: selfFunded ? spend : 0,
      sponsoredLamports: selfFunded ? 0 : spend,
      selfFunded,
      fundingMode: fundingModeFor(selfFunded),
      selfFundedReason,
      estimatedRentLamports: CURVE_SELF_FUNDED_RENT_LAMPORTS,
      vanity: !!groundKey,
    });
  } catch (e) {
    await releaseAnyVanity(reservation);
    await releaseMint(reservation, "curve");
    if (e instanceof ShortfallError) return NextResponse.json(e.payload, { status: 402 });
    if (!(e instanceof UserFacing)) console.error("curve/build error", e instanceof Error ? e.name : "error");
    return fail(e instanceof UserFacing ? e.message : "Could not prepare this launch. Try again.", 502);
  }
}

/**
 * GET /api/curve/build[?owner=<pubkey>] — launch funding status.
 * selfFunded: true when sol.new's sponsor is at/below its reserve floor, so the
 * creator pays the network rent from their own wallet.
 */
export async function GET(req: NextRequest) {
  const regionSelfFundedOnly = isCountrySelfFundedOnly(req);
  const headers = { "Cache-Control": "no-store" };
  if (!devWalletConfigured()) return fail("Launching is not configured yet", 503);
  const dev = loadDevWallet();
  const conn = mainnetFailoverConnection();
  let devBalance: number;
  try {
    devBalance = await conn.getBalance(dev.publicKey, "confirmed");
  } catch {
    return fail("Network busy — try again in a moment", 503);
  }
  let usedToday: number | null = null;
  try {
    usedToday = await countSponsoredFreeToday({ conn });
  } catch {
    /* quota fields fall back to "unknown" below; funding status still usable */
  }
  const quota = freeDailyQuota(usedToday ?? 0);
  const dailyReached = usedToday !== null && dailyFreeLimitReached(usedToday);
  const lowBalance = sponsorBelowFloor(devBalance, DEV_MIN_LAMPORTS);
  const selfFunded = regionSelfFundedOnly || lowBalance || dailyReached;
  const selfFundedReason: SelfFundedReason | null = regionSelfFundedOnly
    ? "region"
    : lowBalance
      ? "low_balance"
      : dailyReached
        ? "daily_limit"
        : null;
  const out: Record<string, unknown> = {
    ok: true,
    selfFunded,
    fundingMode: fundingModeFor(selfFunded),
    selfFundedReason,
    ...quota,
    freeQuotaKnown: usedToday !== null,
    sponsored: !selfFunded,
    selfFundedOnly: regionSelfFundedOnly,
    regionSelfFundedOnly,
    estimatedRentLamports: CURVE_SELF_FUNDED_RENT_LAMPORTS,
    requiredLamports: selfFunded ? curveSelfFundedRequired() : 0,
  };
  const ownerParam = new URL(req.url).searchParams.get("owner");
  if (ownerParam) {
    let owner: PublicKey;
    try {
      owner = new PublicKey(ownerParam.trim());
    } catch {
      return fail("Invalid owner wallet.");
    }
    try {
      const balance = await conn.getBalance(owner, "confirmed");
      out.balanceLamports = balance;
      const short = selfFunded ? computeShortfall(curveSelfFundedRequired(), balance) : null;
      out.sufficientBalance = !short;
      if (short) Object.assign(out, { shortfallLamports: short.shortfallLamports });
    } catch {
      /* status still usable without the balance */
    }
  }
  return NextResponse.json(out, { headers });
}
