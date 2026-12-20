/**
 * POST /api/create/build — sponsored classic SPL token + Metaplex metadata.
 *
 * The dev wallet (MINT_DEV_KEYPAIR) is fee payer and funds all rent + the
 * Metaplex fee. The user's wallet is mint authority (unless revoked in the
 * same tx), optional freeze authority, update authority, and receives the
 * full supply. The server builds every instruction from validated inputs,
 * uploads the metadata JSON to Irys itself, partial-signs (dev + mint) and
 * returns the tx for the user to sign — the user can't alter it without
 * invalidating the dev signature.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { MINT_SIZE } from "@solana/spl-token";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { sealCosignToken } from "@/lib/cosign-token";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { clientIpFrom } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { DEV_ALERT_LAMPORTS, DEV_MIN_LAMPORTS, devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { IrysBalanceError, isIrysGatewayUrl, uploadToIrys } from "@/lib/create-token/irys";
import { MintLimitError, attachMintTx, releaseMint, reserveMint } from "@/lib/create-token/limits";
import { buildCreateTokenInstructions, buildMetadataJson, validateCreateInput } from "@/lib/create-token/token";
import { alertOncePerHour } from "@/lib/create-token/alerts";
import { VanityUnavailableError, releaseAnyVanity, reserveCategoryVanity } from "@/lib/create-token/vanity";

/** Simulated dev-wallet spend is ~0.0133 SOL; refuse anything above this. */
const MAX_DEV_SPEND_LAMPORTS = 20_000_000;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Errors whose message is safe to show (never RPC / internal details). */
class UserFacing extends Error {}

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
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

  const v = validateCreateInput(body);
  if (!v.ok) return fail(v.error);
  if (!isIrysGatewayUrl(v.value.imageUrl)) return fail("Upload a token image first");
  const imageType = IMAGE_TYPES.has(String(body.imageContentType)) ? String(body.imageContentType) : "image/png";

  const dev = loadDevWallet();
  const conn = new Connection(mainnetRpcUrl(), "confirmed");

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
  if (devBalance < DEV_MIN_LAMPORTS) {
    return fail("Free token creation is paused while we top up. Try again soon.", 503);
  }

  const ip = clientIpFrom(req.headers);
  let reservation: string;
  try {
    reservation = await reserveMint({ wallet: owner.toBase58(), ip, conn });
  } catch (e) {
    if (e instanceof MintLimitError) return fail(e.message, e.status);
    return fail("Free token creation is temporarily unavailable", 503);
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
    const tx = new Transaction({
      feePayer: dev.publicKey,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
    }).add(
      ...buildCreateTokenInstructions({
        payer: dev.publicKey,
        owner,
        mint: mint.publicKey,
        input: v.value,
        rawAmount: v.rawAmount,
        metadataUri,
        mintRentLamports: mintRent,
      }),
    );

    // Backstop: the tx must succeed and cost the dev wallet no more than expected.
    const sim = await conn.simulateTransaction(
      new VersionedTransaction(tx.compileMessage()),
      {
        sigVerify: false,
        replaceRecentBlockhash: false,
        commitment: "confirmed",
        accounts: { encoding: "base64", addresses: [dev.publicKey.toBase58()] },
      },
    );
    if (sim.value.err) throw new UserFacing("Could not prepare this token. Check the details and try again.");
    const post = sim.value.accounts?.[0]?.lamports;
    const spend = typeof post === "number" ? devBalance - post : Number.POSITIVE_INFINITY;
    if (!(spend <= MAX_DEV_SPEND_LAMPORTS)) throw new UserFacing("Could not prepare this token. Try again.");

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
    await attachMintTx(reservation, mint.publicKey.toBase58(), signature);

    void notifyEvent(
      {
        kind: "create_token_built",
        emoji: "🪙",
        title: "Token creator: tx built · Type: Flat",
        fields: {
          name: v.value.name,
          symbol: v.value.symbol,
          mint: mint.publicKey.toBase58(),
          owner: `${owner.toBase58().slice(0, 4)}…${owner.toBase58().slice(-4)}`,
          devSpendSol: (spend / 1e9).toFixed(5),
        },
      },
      { req },
    );

    return NextResponse.json({
      ok: true,
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      ...(cosignToken ? { cosignToken } : {}),
      mint: mint.publicKey.toBase58(),
      signature,
      metadataUri,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
      sponsoredLamports: spend,
      vanity: vanityCategory || null,
    });
  } catch (e) {
    await releaseAnyVanity(reservation);
    await releaseMint(reservation);
    return fail(e instanceof UserFacing ? e.message : "Could not prepare this token. Try again.", 502);
  }
}
