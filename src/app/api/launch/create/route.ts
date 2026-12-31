// @ts-nocheck
import { NextRequest, NextResponse } from "next/server";
import { enforceLaunchBotCheckForRequest, LAUNCH_ACTIONS } from "@/lib/launch-bot-check";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@coral-xyz/anchor";
import { PumpFunSDK } from "pumpdotfun-sdk";
import { notifyEvent } from "@/lib/notify";
import {
  VanityUnavailableError,
  markAnyVanityUsed,
  releaseAnyVanity,
  reserveCategoryVanity,
} from "@/lib/create-token/vanity";

import { mainnetRpcUrl } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";

function heliusRpc() {
  return mainnetRpcUrl();
}

export async function POST(req: NextRequest) {
  try {
    const parsedBody = (await req.json()) as Record<string, unknown>;
    if (!parsedBody || typeof parsedBody !== "object") {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    // Bot check (Cloudflare Turnstile): pump.fun / Bags launches only from the sol.new web UI.
    const botCheck = await enforceLaunchBotCheckForRequest(req, parsedBody, LAUNCH_ACTIONS.pump);
    if (botCheck) return botCheck;
    const { name, symbol, metadataUri, creatorWallet, vanityCategory } = parsedBody as {
      name?: string;
      symbol?: string;
      metadataUri?: string;
      creatorWallet?: string;
      vanityCategory?: unknown;
    };
    if (!name || !symbol || !metadataUri || !creatorWallet) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const connection = new Connection(heliusRpc(), "confirmed");
    const creator = new PublicKey(creatorWallet);

    // Dummy wallet — only needs publicKey for building instructions, no signing on server
    const dummyWallet = {
      publicKey: creator,
      signTransaction: async (tx: unknown) => tx,
      signAllTransactions: async (txs: unknown[]) => txs,
    };
    const provider = new AnchorProvider(connection, dummyWallet as any, { commitment: "confirmed" });
    const sdk = new PumpFunSDK(provider);

    // Optional pre-ground vanity style (same picker + pools as /create, /curve, /fair).
    // Users choose a category only, never a specific address. Random = fresh keypair.
    const vanityReservation = "pump-" + crypto.randomUUID();
    const vanityCat = typeof vanityCategory === "string" ? vanityCategory.trim() : "";
    let mintKeypair: Keypair;
    if (vanityCat) {
      try {
        mintKeypair = await reserveCategoryVanity(vanityCat, vanityReservation, async (pk) => {
          const info = await connection.getAccountInfo(new PublicKey(pk), "confirmed");
          return info !== null;
        });
        // The partially signed tx leaves this server, so treat the key as used.
        await markAnyVanityUsed(vanityReservation, creator.toBase58()).catch(() => {});
      } catch (e) {
        await releaseAnyVanity(vanityReservation).catch(() => {});
        if (e instanceof VanityUnavailableError) {
          return NextResponse.json({ error: e.message }, { status: 409 });
        }
        throw e;
      }
    } else {
      mintKeypair = Keypair.generate();
    }

    // Build the create transaction
    const tx = await sdk.getCreateInstructions(creator, name, symbol, metadataUri, mintKeypair);

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    tx.feePayer = creator;
    tx.recentBlockhash = blockhash;

    // Partial-sign with mint keypair — client will add the user (creator) signature
    tx.partialSign(mintKeypair);

    const serializedTx = tx.serialize({ requireAllSignatures: false }).toString("base64");

    notifyEvent({
      kind: "pump_launch_tx_built",
      emoji: "🚀",
      title: "Pump.fun create tx built · Type: Pump / Bags",
      fields: { name, symbol, mint: mintKeypair.publicKey.toBase58(), creator: creatorWallet },
    }, { req });

    return NextResponse.json({
      ok: true,
      tx: serializedTx,
      mint: mintKeypair.publicKey.toBase58(),
      blockhash,
      lastValidBlockHeight,
    });
  } catch (e: unknown) {
    console.error("launch/create error:", e);
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
