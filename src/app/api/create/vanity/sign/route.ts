/**
 * POST /api/create/vanity/sign — add the reserved vanity mint's signature to a
 * browser-built launch transaction. Body: { reservationId, tx (base64), done? }.
 * Only signs token-launch transactions that create exactly that mint, where the
 * mint is a signer but never the fee payer and never the source of a System
 * instruction. The secret never leaves the server.
 * done: true marks the key used. release: true returns an unused key to the pool.
 */
import { NextRequest, NextResponse } from "next/server";
import { enforceVanitySignBotCheck } from "@/lib/launch-bot-check";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { markAnyVanityUsed, releaseAnyVanity } from "@/lib/create-token/vanity";
import {
  loadReservedVanityKeypair,
  validateMintCreationTx,
  type DecodedIx,
} from "@/lib/create-token/vanity-client-sign";

export const dynamic = "force-dynamic";

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

type Parsed = {
  feePayer: string;
  signers: string[];
  ixs: DecodedIx[];
  sign: (kp: Keypair) => string;
};

function parseTx(bytes: Uint8Array): Parsed {
  // Legacy transactions only start with a signature count; versioned messages
  // set the high bit of the first message byte (after the signatures).
  let legacy: Transaction | null = null;
  try {
    legacy = Transaction.from(bytes);
  } catch {
    legacy = null;
  }
  if (legacy && legacy.signatures.length > 0) {
    const tx = legacy;
    const msg = tx.compileMessage();
    const keys = msg.accountKeys.map((k) => k.toBase58());
    return {
      feePayer: keys[0] ?? "",
      signers: keys.slice(0, msg.header.numRequiredSignatures),
      ixs: msg.instructions.map((ix) => ({
        programId: keys[ix.programIdIndex] ?? "",
        keys: ix.accounts.map((i) => keys[i] ?? ""),
        data: bs58.decode(ix.data),
      })),
      sign: (kp) => {
        tx.partialSign(kp);
        return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
      },
    };
  }
  const vtx = VersionedTransaction.deserialize(bytes);
  const msg = vtx.message;
  const keys = msg.staticAccountKeys.map((k) => k.toBase58());
  return {
    feePayer: keys[0] ?? "",
    signers: keys.slice(0, msg.header.numRequiredSignatures),
    ixs: msg.compiledInstructions.map((ix) => ({
      programId: keys[ix.programIdIndex] ?? "",
      keys: Array.from(ix.accountKeyIndexes).map((i) => keys[i] ?? ""),
      data: ix.data,
    })),
    sign: (kp) => {
      vtx.sign([kp]);
      return Buffer.from(vtx.serialize()).toString("base64");
    },
  };
}

export async function POST(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  try {
    const over = await hitRateLimits([{ key: "create:vanity:sign:ip:" + ip, limit: 60, windowSec: 3600 }]);
    if (over) return fail("Too many requests. Try again later.", 429);
  } catch {
    /* signing is bound to an unguessable reservation */
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("Invalid JSON");
  }
  const reservationId = typeof body?.reservationId === "string" ? body.reservationId : "";
  if (!/^client-[A-Za-z0-9-]{8,70}$/.test(reservationId)) return fail("Unknown address reservation.");

  if (body.release === true) {
    await releaseAnyVanity(reservationId).catch(() => {});
    return NextResponse.json({ ok: true });
  }

  const kp = await loadReservedVanityKeypair(reservationId).catch(() => null);
  if (!kp) return fail("That address reservation expired. Pick the address style again.", 409);

  if (body.done === true && typeof body.tx !== "string") {
    await markAnyVanityUsed(reservationId, "client").catch(() => {});
    return NextResponse.json({ ok: true });
  }

  if (typeof body.tx !== "string" || body.tx.length > 8000) return fail("Missing transaction.");
  let parsed: Parsed;
  try {
    parsed = parseTx(new Uint8Array(Buffer.from(body.tx, "base64")));
  } catch {
    return fail("Could not read transaction.");
  }
  const mint = kp.publicKey.toBase58();
  const verdict = validateMintCreationTx(parsed.ixs, parsed.signers, parsed.feePayer, mint);
  if (!verdict.ok) return fail(verdict.error, 403);

  // Bot check (Cloudflare Turnstile): mint co-signatures for browser-built
  // launches (Meteora / Genesis on /token) only from the sol.new web UI.
  {
    const botCheck = await enforceVanitySignBotCheck(req, body, reservationId);
    if (botCheck) return botCheck;
  }

  let signed: string;
  try {
    signed = parsed.sign(kp);
  } catch {
    return fail("Could not sign transaction.", 500);
  }
  if (body.done === true) await markAnyVanityUsed(reservationId, "client").catch(() => {});
  return NextResponse.json({ ok: true, tx: signed, mint }, { headers: { "Cache-Control": "no-store" } });
}
