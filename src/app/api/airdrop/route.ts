import { NextRequest, NextResponse } from "next/server";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
  Connection,
} from "@solana/web3.js";
import { notifyEvent } from "@/lib/notify";
import { devnetRpcEndpoints, mainnetRpcEndpoints } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { consumeOnce } from "@/lib/db";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** Ask an RPC whether a blockhash is still valid on that cluster. null = couldn't tell. */
async function blockhashValidOn(endpoints: string[], blockhash: string): Promise<boolean | null> {
  for (const url of endpoints) {
    try {
      const conn = new Connection(url, "confirmed");
      const r = await conn.isBlockhashValid(blockhash, { commitment: "confirmed" });
      return Boolean(r.value);
    } catch {
      /* next */
    }
  }
  return null;
}

/**
 * The faucet key must only ever sign devnet transactions (audit M-7). A
 * client-supplied blockhash is accepted only when a devnet RPC confirms it, or
 * — if the Worker can't reach devnet (public devnet blocks CF IPs) — when
 * mainnet positively says it is NOT a mainnet blockhash. Anything else: refuse.
 */
async function isDevnetBlockhash(blockhash: string): Promise<boolean> {
  if (!BASE58_RE.test(blockhash) || blockhash.length < 32 || blockhash.length > 44) return false;
  const onDevnet = await blockhashValidOn(devnetRpcEndpoints(), blockhash);
  if (onDevnet === true) return true;
  if (onDevnet === false) return false;
  const onMainnet = await blockhashValidOn(mainnetRpcEndpoints(), blockhash);
  return onMainnet === false;
}

/** Confirmed on devnet with no error? null = couldn't reach devnet. */
async function devnetSignatureConfirmed(signature: string): Promise<boolean | null> {
  for (const url of devnetRpcEndpoints()) {
    try {
      const conn = new Connection(url, "confirmed");
      const st = await conn.getSignatureStatuses([signature]);
      const v = st.value[0];
      return Boolean(v && !v.err && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized"));
    } catch {
      /* next */
    }
  }
  return null;
}

const AIRDROP_AMOUNT = 0.1 * LAMPORTS_PER_SOL;

function getFaucetKeypair(): Keypair {
  const raw = process.env.FAUCET_PRIVATE_KEY?.trim();
  if (!raw) throw new Error("FAUCET_PRIVATE_KEY not configured");
  const key = JSON.parse(raw) as number[];
  if (!Array.isArray(key) || key.length < 32) {
    throw new Error("FAUCET_PRIVATE_KEY invalid");
  }
  return Keypair.fromSecretKey(new Uint8Array(key));
}

async function tryServerSend(
  recipient: PublicKey,
  faucet: Keypair,
): Promise<{ signature: string; method: string } | null> {
  for (const url of devnetRpcEndpoints()) {
    try {
      const conn = new Connection(url, "confirmed");
      try {
        const sig = await conn.requestAirdrop(recipient, AIRDROP_AMOUNT);
        for (let i = 0; i < 20; i++) {
          const st = await conn.getSignatureStatuses([sig]);
          const v = st.value[0];
          if (v?.err) throw new Error(JSON.stringify(v.err));
          if (
            v?.confirmationStatus === "confirmed" ||
            v?.confirmationStatus === "finalized"
          ) {
            return { signature: sig, method: "requestAirdrop" };
          }
          await new Promise((r) => setTimeout(r, 800));
        }
      } catch {
        /* try faucet transfer */
      }

      const bal = await conn.getBalance(faucet.publicKey, "confirmed");
      if (bal < AIRDROP_AMOUNT + 10_000) continue;

      const { blockhash, lastValidBlockHeight } =
        await conn.getLatestBlockhash("confirmed");
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: faucet.publicKey,
          toPubkey: recipient,
          lamports: AIRDROP_AMOUNT,
        }),
      );
      tx.recentBlockhash = blockhash;
      tx.feePayer = faucet.publicKey;
      tx.sign(faucet);
      const sig = await conn.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
      for (let i = 0; i < 20; i++) {
        const st = await conn.getSignatureStatuses([sig]);
        const v = st.value[0];
        if (v?.err) throw new Error(JSON.stringify(v.err));
        if (
          v?.confirmationStatus === "confirmed" ||
          v?.confirmationStatus === "finalized"
        ) {
          return { signature: sig, method: "faucet" };
        }
        if ((await conn.getBlockHeight("confirmed")) > lastValidBlockHeight) {
          break;
        }
        await new Promise((r) => setTimeout(r, 800));
      }
    } catch {
      /* next rpc */
    }
  }
  return null;
}

export async function GET() {
  try {
    const faucet = getFaucetKeypair();
    let balance: number | null = null;
    for (const url of devnetRpcEndpoints()) {
      try {
        const conn = new Connection(url, "confirmed");
        balance =
          (await conn.getBalance(faucet.publicKey, "confirmed")) /
          LAMPORTS_PER_SOL;
        break;
      } catch {
        /* next */
      }
    }
    return NextResponse.json({
      ok: true,
      address: faucet.publicKey.toBase58(),
      balance,
    });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: "Faucet unavailable",
        address: null,
        balance: null,
      },
      { status: 503 },
    );
  }
}

export async function POST(req: NextRequest) {
  // Turso-backed per-IP limit (audit M-7). One claim takes up to 3 calls
  // (try → sign → report), so 6/hr ≈ 2 claims/hr. Fails closed.
  const ipLimited = await enforceRateLimits([ipRule(req.headers, "airdrop", 6, 3600)], { failClosed: true });
  if (ipLimited) return ipLimited;
  try {
    const body = (await req.json()) as {
      address?: string;
      signature?: string;
      /** Client-fetched devnet blockhash for faucet-signed tx */
      blockhash?: string;
      lastValidBlockHeight?: number;
    };
    const address = body.address?.trim();
    if (!address) {
      return NextResponse.json({ ok: false, error: "Missing address" }, { status: 400 });
    }
    let recipient: PublicKey;
    try {
      recipient = new PublicKey(address);
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid address" }, { status: 400 });
    }

    const faucet = getFaucetKeypair();

    // Client reports its broadcast. Only notify for a signature that is
    // actually confirmed on devnet, once (audit M-7).
    if (typeof body.signature === "string" && !body.blockhash) {
      const sig = body.signature.trim();
      if (sig.length < 64 || sig.length > 100 || !BASE58_RE.test(sig)) {
        return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 400 });
      }
      const confirmed = await devnetSignatureConfirmed(sig);
      if (confirmed === false) {
        return NextResponse.json({ ok: false, error: "Signature not confirmed on devnet" }, { status: 400 });
      }
      const first = confirmed === true && (await consumeOnce("airdrop-notify", sig, Date.now() / 1000 + 86_400).catch(() => false));
      if (first) void notifyEvent(
        {
          kind: "airdrop",
          emoji: "💧",
          title: "Devnet airdrop sent",
          fields: {
            recipient: address,
            amount: 0.1,
            signature: sig,
            method: "client_broadcast",
          },
        },
        { req },
      );
      return NextResponse.json({
        ok: true,
        signature: sig,
        amount: 0.1,
        method: "client_broadcast",
        explorer: `/receipt/${sig}`,
      });
    }

    // Per-recipient cap ≈ 2 airdrops/day. A claim can hit this twice (server
    // try, then the client-blockhash sign), so the bucket allows 4.
    const recipientLimited = await enforceRateLimits(
      [{ key: `airdrop:to:${recipient.toBase58()}`, limit: 4, windowSec: 86_400 }],
      { failClosed: true, message: "This wallet already got today's devnet SOL. Try again tomorrow." },
    );

    // Client provides blockhash → we sign → client broadcasts
    if (body.blockhash) {
      if (recipientLimited) return recipientLimited;
      if (typeof body.blockhash !== "string" || !(await isDevnetBlockhash(body.blockhash))) {
        return NextResponse.json({ ok: false, error: "Blockhash is not a current devnet blockhash" }, { status: 400 });
      }
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: faucet.publicKey,
          toPubkey: recipient,
          lamports: AIRDROP_AMOUNT,
        }),
      );
      tx.recentBlockhash = body.blockhash;
      tx.feePayer = faucet.publicKey;
      tx.sign(faucet);
      return NextResponse.json({
        ok: false,
        needsClientBroadcast: true,
        transaction: Buffer.from(
          tx.serialize({ requireAllSignatures: true }),
        ).toString("base64"),
        blockhash: body.blockhash,
        lastValidBlockHeight: body.lastValidBlockHeight ?? null,
        faucet: faucet.publicKey.toBase58(),
        amount: 0.1,
      });
    }

    if (recipientLimited) return recipientLimited;

    // Try server-side first
    const sent = await tryServerSend(recipient, faucet);
    if (sent) {
      void notifyEvent(
        {
          kind: "airdrop",
          emoji: "💧",
          title: "Devnet airdrop sent",
          fields: {
            recipient: address,
            amount: 0.1,
            signature: sent.signature,
            method: sent.method,
          },
        },
        { req },
      );
      return NextResponse.json({
        ok: true,
        signature: sent.signature,
        amount: 0.1,
        method: sent.method,
        explorer: `/receipt/${sent.signature}`,
      });
    }

    // Tell client to fetch blockhash and retry with client broadcast path
    return NextResponse.json({
      ok: false,
      needsClientBroadcast: true,
      needsBlockhash: true,
      error:
        "Worker cannot reach devnet RPC (IP blocked). Client will fetch blockhash and broadcast.",
      faucet: faucet.publicKey.toBase58(),
      amount: 0.1,
    });
  } catch (e) {
    const msg = redactRpcError(e, "Airdrop failed");
    void notifyEvent(
      {
        kind: "airdrop_error",
        emoji: "⚠️",
        title: "Airdrop failed",
        fields: { error: msg.slice(0, 400) },
      },
      { req },
    );
    return NextResponse.json({ ok: false, error: "Airdrop failed" }, { status: 500 });
  }
}
