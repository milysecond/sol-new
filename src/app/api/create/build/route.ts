/**
 * POST /api/create/build — classic SPL token + Metaplex metadata.
 * The creator pays a $1 Flat launch fee (in SOL, live price) via one atomic
 * SystemProgram transfer from the creator to the sol.new launch-fee treasury
 * inside the same transaction, so the fee is only paid if the token is created.
 *
 * Normally the dev wallet (MINT_DEV_KEYPAIR) is fee payer and funds all rent +
 * the Metaplex fee. When devWk hits its reserve floor (DEV_MIN_LAMPORTS), the
 * route automatically falls back to self-funded mode where the creator's wallet
 * is fee payer and pays rent + the $1 fee directly (devWk does not sign and
 * spends 0 lamports).
 *
 * GET /api/create/build[?owner=<pubkey>] — quote the $1 Flat launch fee,
 * current fundingMode/selfFunded status, and (with owner) balance/shortfall.
 */
import { NextRequest, NextResponse } from "next/server";
import { enforceLaunchBotCheckForRequest, LAUNCH_ACTIONS } from "@/lib/launch-bot-check";
import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { MINT_SIZE } from "@solana/spl-token";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { sealCosignToken } from "@/lib/cosign-token";
import { mainnetFailoverConnection, mainnetRpcCall } from "@/lib/rpc-server";
import { COMPUTE_BUDGET_PROGRAM_ID, buildV1Transaction } from "@/lib/solana-v1-tx";
import { clientIpFrom } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { DEV_ALERT_LAMPORTS, devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { IrysBalanceError, isIrysGatewayUrl, uploadToIrys } from "@/lib/create-token/irys";
import { MintLimitError, attachMintTx, countSponsoredFreeToday, releaseMint, reserveMint } from "@/lib/create-token/limits";
import {
  CREATE_CU_LIMIT,
  CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
  CREATE_V1_PRIORITY_FEE_LAMPORTS,
  buildCreateTokenInstructions,
  buildMetadataJson,
  validateCreateInput,
} from "@/lib/create-token/token";
import { alertOncePerHour } from "@/lib/create-token/alerts";
import {
  FLAT_LAUNCH_FEE_RECIPIENT,
  FLAT_LAUNCH_FEE_USD,
  buildFlatLaunchFeeInstruction,
  flatLaunchFeeInsufficientMessage,
  flatLaunchFeeLamports,
  flatLaunchFeeRequiredBalance,
} from "@/lib/flat-launch-fee";
import { fetchFairFeeSolUsd } from "@/lib/fair-launch-fee";
import { VanityUnavailableError, releaseAnyVanity, reserveCategoryVanity } from "@/lib/create-token/vanity";
import {
  FLAT_SELF_FUNDED_RENT_LAMPORTS,
  SELF_FUNDED_FEE_BUFFER_LAMPORTS,
  computeShortfall,
  flatSelfFundedRequired,
  fundingModeFor,
  insufficientSolPayload,
  freeDailyQuota,
  type SelfFundedReason,
} from "@/lib/self-funded-launch";
import {
  BANNED_WALLET_ERROR,
  anyWalletBannedFromLaunch,
  isCountrySelfFundedOnly,
} from "@/lib/launch-abuse";
import { verifyCreateTx } from "@/lib/verify-tx";

/** Simulated dev-wallet rent spend is ~0.0133 SOL; refuse anything above this. */
const MAX_DEV_SPEND_LAMPORTS = 20_000_000;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Errors whose message is safe to show (never RPC / internal details). */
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

export async function GET(req: NextRequest) {
  const regionSelfFundedOnly = isCountrySelfFundedOnly(req);
  const conn = mainnetFailoverConnection();
  const price = await fetchFairFeeSolUsd();
  const lamports = flatLaunchFeeLamports(price.solUsd);
  let usedToday: number | null = null;
  try {
    usedToday = await countSponsoredFreeToday({ conn });
  } catch {
    /* quota fields fall back to "unknown" below; funding status still usable */
  }
  const quota = freeDailyQuota(usedToday ?? 0);
  // Flat is never free / never sponsored: always self-funded for everyone (quota fields are informational).
  const selfFunded = true;
  const selfFundedReason: SelfFundedReason = regionSelfFundedOnly ? "region" : "flat";
  const requiredLamports = selfFunded ? flatSelfFundedRequired(lamports) : flatLaunchFeeRequiredBalance(lamports);

  const base: Record<string, unknown> = {
    selfFundedReason,
    ...quota,
    freeQuotaKnown: usedToday !== null,
    sponsored: false,
    selfFundedOnly: true,
    freeAvailable: false,
    regionSelfFundedOnly,
    ok: true,
    feeUsd: FLAT_LAUNCH_FEE_USD,
    lamports,
    sol: lamports / 1e9,
    recipient: FLAT_LAUNCH_FEE_RECIPIENT,
    solUsd: price.solUsd,
    priceSource: price.source,
    selfFunded,
    fundingMode: fundingModeFor(selfFunded),
    estimatedRentLamports: FLAT_SELF_FUNDED_RENT_LAMPORTS,
    requiredLamports,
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
      base.balanceLamports = balance;
      const short = computeShortfall(requiredLamports, balance);
      base.sufficientBalance = !short;
      if (short) base.shortfallLamports = short.shortfallLamports;
    } catch {
      /* quote still usable without the balance */
    }
  }
  return NextResponse.json(base, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  if (!devWalletConfigured()) return fail("Token creation is not configured yet", 503);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("Invalid JSON");
  }
  if (!body || typeof body !== "object") return fail("Invalid JSON");

  let owner: PublicKey;
  try {
    owner = new PublicKey(String(body.owner ?? ""));
    if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error("off curve");
  } catch {
    return fail("Connect a wallet first");
  }

  // Bot check (Cloudflare Turnstile): Flat launches only from the sol.new web UI.
  {
    const botCheck = await enforceLaunchBotCheckForRequest(req, body, LAUNCH_ACTIONS.flat);
    if (botCheck) return botCheck;
  }

  // Launch-abuse guard: banned spam-ring wallets cannot launch at all.
  if (anyWalletBannedFromLaunch(owner.toBase58(), body.creator, body.wallet, body.payer)) {
    return NextResponse.json({ ok: false, error: BANNED_WALLET_ERROR }, { status: 403 });
  }
  // Regions with free launches disabled (e.g. Indonesia) are always self-funded.
  const regionSelfFundedOnly = isCountrySelfFundedOnly(req);

  const v = validateCreateInput(body);
  if (!v.ok) return fail(v.error);
  if (!isIrysGatewayUrl(v.value.imageUrl)) return fail("Upload a token image first");
  const imageType = IMAGE_TYPES.has(String(body.imageContentType)) ? String(body.imageContentType) : "image/png";

  const dev = loadDevWallet();
  const conn = mainnetFailoverConnection();

  let devBalance: number;
  try {
    devBalance = await conn.getBalance(dev.publicKey, "confirmed");
  } catch {
    return fail("Network busy — try again in a moment", 503);
  }
  if (devBalance < DEV_ALERT_LAMPORTS) {
    void alertOncePerHour("create_dev_low", "/create dev wallet low", {
      wallet: dev.publicKey.toBase58(),
      sol: (devBalance / 1e9).toFixed(4),
    });
  }

  // Reserve floor reached: don't block — fall back to the creator paying rent + $1 fee.
  // Flat is never free / never sponsored: always build the self-funded tx (devWk spends 0).
  const selfFunded = true;
  const selfFundedReason: SelfFundedReason = regionSelfFundedOnly ? "region" : "flat";

  // $1 Flat launch fee (same live SOL/USD quoting as the $1 Fair launch fee).
  const feePrice = await fetchFairFeeSolUsd();
  const feeLamports = flatLaunchFeeLamports(feePrice.solUsd);
  if (owner.equals(dev.publicKey)) return fail("This wallet can't create a Flat token", 400);
  let ownerBalance: number;
  try {
    ownerBalance = await conn.getBalance(owner, "confirmed");
  } catch {
    return fail("Network busy — try again in a moment", 503);
  }
  if (selfFunded) {
    const short = computeShortfall(flatSelfFundedRequired(feeLamports), ownerBalance);
    if (short) return NextResponse.json(insufficientSolPayload("flat", short), { status: 402 });
  } else if (ownerBalance < flatLaunchFeeRequiredBalance(feeLamports)) {
    return fail(flatLaunchFeeInsufficientMessage(feeLamports, ownerBalance), 402);
  }

  const ip = clientIpFrom(req.headers);
  let reservation: string;
  try {
    const reserved = await reserveMint({ wallet: owner.toBase58(), ip, conn, kind: "create", selfFunded });
    reservation = reserved.id;
  } catch (e) {
    if (e instanceof MintLimitError) return fail(e.message, e.status);
    return fail("Token creation is temporarily unavailable", 503);
  }

  try {
    const meta = buildMetadataJson(v.value, imageType);
    let metadataUri: string;
    try {
      ({ url: metadataUri } = await uploadToIrys(
        new TextEncoder().encode(JSON.stringify(meta)),
        "application/json",
        dev.secretKey,
      ));
    } catch (e) {
      if (e instanceof IrysBalanceError) {
        void alertOncePerHour("create_irys_empty", "Irys balance empty — /create uploads failing", {
          wallet: dev.publicKey.toBase58(),
        });
        throw new UserFacing("Token storage is being topped up. Try again shortly.");
      }
      throw new UserFacing("Metadata upload failed. Try again.");
    }

    // Optional pre-ground vanity style: the server claims the next address in it.
    // Users choose a category only, never a specific address.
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
      } catch (e) {
        if (e instanceof VanityUnavailableError) throw new UserFacing(e.message);
        throw e;
      }
    } else {
      mint = Keypair.generate();
    }
    const [mintRent, latest] = await Promise.all([
      conn.getMinimumBalanceForRentExemption(MINT_SIZE),
      conn.getLatestBlockhash("confirmed"),
    ]);

    const rentPayer = selfFunded ? owner : dev.publicKey;
    const allIxs = [
      ...buildCreateTokenInstructions({
        payer: rentPayer,
        owner,
        mint: mint.publicKey,
        input: v.value,
        rawAmount: v.rawAmount,
        metadataUri,
        mintRentLamports: mintRent,
      }),
      // $1 Flat launch fee, paid atomically by the creator in the same tx.
      buildFlatLaunchFeeInstruction(owner, feeLamports),
    ];

    const signFirst = Boolean(body.signFirst || body.walletKind === "external");
    // Default to Solana v1 (SIMD-0385, 4,096-byte format). External browser wallets
    // (Phantom/Solflare/Backpack) currently require legacy wire format unless the
    // caller explicitly requests txVersion: "v1".
    const useV1 = !signFirst || body.txVersion === "v1";

    let txBase64: string;
    let txVersion: "v1" | "legacy";
    let rentSpend: number;
    let ownerSpend: number;
    let signature: string;
    let cosignToken: string | undefined;

    const verifyExpect = {
      user: owner,
      mint: mint.publicKey,
      decimals: v.value.decimals,
      rawSupply: v.rawAmount,
      revokeMint: v.value.revokeMint,
      revokeFreeze: v.value.revokeFreeze,
      lockMetadata: v.value.lockMetadata,
      feeLamports,
      selfFunded,
    };

    const handleSimResult = (sim: {
      value: {
        err: unknown;
        logs?: string[] | null;
        accounts?: Array<{ lamports?: number } | null> | null;
      };
    }) => {
      if (sim.value.err) {
        const logs = (sim.value.logs ?? []).join("\n");
        if (selfFunded && /insufficient (lamports|funds)|no record of a prior credit/i.test(logs)) {
          throw new ShortfallError(
            insufficientSolPayload(
              "flat",
              computeShortfall(flatSelfFundedRequired(feeLamports), ownerBalance) ?? {
                requiredLamports: flatSelfFundedRequired(feeLamports),
                currentLamports: ownerBalance,
                shortfallLamports: 0,
              },
            ),
          );
        }
        if (/insufficient (lamports|funds)/i.test(logs)) {
          throw new UserFacing(flatLaunchFeeInsufficientMessage(feeLamports, ownerBalance));
        }
        throw new UserFacing("Could not prepare this token. Check the details and try again.");
      }
      const post = sim.value.accounts?.[0]?.lamports;
      if (selfFunded) {
        // devWk must spend nothing on a self-funded launch (it only receives the $1 fee).
        const devPost = sim.value.accounts?.[1]?.lamports;
        const devSpend = typeof devPost === "number" ? devBalance - devPost : Number.POSITIVE_INFINITY;
        if (!(devSpend <= 0)) throw new UserFacing("Could not prepare this token. Try again.");

        let totalSpend = typeof post === "number" ? ownerBalance - post : Number.POSITIVE_INFINITY;
        if (!Number.isFinite(totalSpend) || totalSpend <= 0) {
          totalSpend = feeLamports + FLAT_SELF_FUNDED_RENT_LAMPORTS;
        }
        const computedRent = totalSpend - feeLamports;
        if (!(computedRent <= MAX_DEV_SPEND_LAMPORTS)) {
          throw new UserFacing("Could not prepare this token. Try again.");
        }
        const short = computeShortfall(totalSpend + SELF_FUNDED_FEE_BUFFER_LAMPORTS, ownerBalance);
        if (short) throw new ShortfallError(insufficientSolPayload("flat", short));
        return { rentSpend: Math.max(0, computedRent), ownerSpend: totalSpend };
      }

      const devSpend = typeof post === "number" ? devBalance - post : Number.POSITIVE_INFINITY;
      if (!(devSpend <= MAX_DEV_SPEND_LAMPORTS)) throw new UserFacing("Could not prepare this token. Try again.");
      return { rentSpend: devSpend, ownerSpend: feeLamports };
    };

    const simAddresses = [rentPayer.toBase58(), dev.publicKey.toBase58()];

    if (useV1) {
      txVersion = "v1";
      const v1Ixs = allIxs.filter((ix) => ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID);
      const v1Config = {
        computeUnitLimit: CREATE_CU_LIMIT,
        priorityFeeLamports: CREATE_V1_PRIORITY_FEE_LAMPORTS,
        loadedAccountsDataSizeLimit: CREATE_V1_LOADED_ACCOUNTS_DATA_SIZE_LIMIT,
      };
      const v1Unsigned = buildV1Transaction({
        feePayer: rentPayer,
        recentBlockhash: latest.blockhash,
        instructions: v1Ixs,
        config: v1Config,
        signers: [],
        requireAllSignatures: false,
      });

      // Same check the client runs before signing.
      verifyCreateTx(v1Unsigned.raw, verifyExpect);

      // Backstop: the v1 tx must succeed and cost the expected payer no more than allowed.
      const sim = await mainnetRpcCall<{
        value: {
          err: unknown;
          logs?: string[] | null;
          accounts?: Array<{ lamports?: number } | null> | null;
        };
      }>("simulateTransaction", [
        v1Unsigned.base64,
        {
          encoding: "base64",
          sigVerify: false,
          replaceRecentBlockhash: false,
          commitment: "confirmed",
          accounts: { encoding: "base64", addresses: simAddresses },
        },
      ]);
      ({ rentSpend, ownerSpend } = handleSimResult(sim));

      if (selfFunded) {
        // devWk is not a signer and spends nothing; only the ephemeral mint key co-signs.
        if (signFirst) {
          cosignToken = await sealCosignToken({
            v1Tx: v1Unsigned,
            userPubkey: owner.toBase58(),
            ephemeralKeypairs: [mint],
          });
          txBase64 = v1Unsigned.base64;
        } else {
          const v1Partial = buildV1Transaction({
            feePayer: owner,
            recentBlockhash: latest.blockhash,
            instructions: v1Ixs,
            config: v1Config,
            signers: [mint],
            requireAllSignatures: false,
          });
          txBase64 = v1Partial.base64;
        }
        signature = "";
      } else if (signFirst) {
        signature = bs58.encode(nacl.sign.detached(v1Unsigned.messageBytes, dev.secretKey));
        cosignToken = await sealCosignToken({
          v1Tx: v1Unsigned,
          userPubkey: owner.toBase58(),
          sponsorPubkey: dev.publicKey.toBase58(),
          ephemeralKeypairs: [mint],
        });
        txBase64 = v1Unsigned.base64;
      } else {
        const v1Partial = buildV1Transaction({
          feePayer: dev.publicKey,
          recentBlockhash: latest.blockhash,
          instructions: v1Ixs,
          config: v1Config,
          signers: [dev, mint],
          requireAllSignatures: false,
        });
        signature = v1Partial.signature;
        txBase64 = v1Partial.base64;
      }
    } else {
      txVersion = "legacy";
      const tx = new Transaction({
        feePayer: rentPayer,
        blockhash: latest.blockhash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
      }).add(...allIxs);

      // Same check the client runs before signing.
      verifyCreateTx(tx, verifyExpect);

      // Backstop: the tx must succeed and cost the expected payer no more than allowed.
      const sim = await conn.simulateTransaction(
        new VersionedTransaction(tx.compileMessage()),
        {
          sigVerify: false,
          replaceRecentBlockhash: false,
          commitment: "confirmed",
          accounts: { encoding: "base64", addresses: simAddresses },
        },
      );
      ({ rentSpend, ownerSpend } = handleSimResult(sim));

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
        txBase64 = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
        signature = "";
      } else {
        signature = bs58.encode(nacl.sign.detached(tx.serializeMessage(), dev.secretKey));
        cosignToken = await sealCosignToken({
          tx,
          userPubkey: owner.toBase58(),
          sponsorPubkey: dev.publicKey.toBase58(),
          ephemeralKeypairs: [mint],
        });
        txBase64 = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
      }
    }
    await attachMintTx(reservation, mint.publicKey.toBase58(), signature);

    void notifyEvent(
      {
        kind: "create_token_built",
        emoji: "🪙",
        title: selfFunded ? "Token creator: tx built · Type: Flat (self-funded)" : "Token creator: tx built · Type: Flat",
        fields: {
          name: v.value.name,
          symbol: v.value.symbol,
          mint: mint.publicKey.toBase58(),
          owner: `${owner.toBase58().slice(0, 4)}…${owner.toBase58().slice(-4)}`,
          fundingMode: fundingModeFor(selfFunded),
          devSpendSol: ((selfFunded ? 0 : rentSpend) / 1e9).toFixed(5),
          flatFeeSol: (feeLamports / 1e9).toFixed(5),
        },
      },
      { req },
    );

    return NextResponse.json({
      ok: true,
      transaction: txBase64,
      txVersion,
      ...(txVersion === "v1" ? { v1Transaction: txBase64 } : {}),
      ...(cosignToken ? { cosignToken } : {}),
      mint: mint.publicKey.toBase58(),
      signature,
      metadataUri,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
      costLamports: ownerSpend,
      sponsoredLamports: selfFunded ? 0 : rentSpend,
      selfFunded,
      fundingMode: fundingModeFor(selfFunded),
      selfFundedReason,
      estimatedRentLamports: FLAT_SELF_FUNDED_RENT_LAMPORTS,
      feeUsd: FLAT_LAUNCH_FEE_USD,
      feeLamports,
      feeRecipient: FLAT_LAUNCH_FEE_RECIPIENT,
      vanity: vanityCategory || null,
    });
  } catch (e) {
    await releaseAnyVanity(reservation);
    await releaseMint(reservation);
    if (e instanceof ShortfallError) return NextResponse.json(e.payload, { status: 402 });
    return fail(e instanceof UserFacing ? e.message : "Could not prepare this token. Try again.", 502);
  }
}
