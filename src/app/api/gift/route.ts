import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { initDb, saveClaimLink, getClaimLink, markClaimLinkClaimed } from "@/lib/db";
import { notifyEvent } from "@/lib/notify";
import { redactRpcError } from "@/lib/redact-error";

const recentIPs = new Map<string, number[]>();
const RATE_LIMIT = 20;
const WINDOW_MS = 60_000;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (recentIPs.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (timestamps.length >= RATE_LIMIT) return true;
  timestamps.push(now);
  recentIPs.set(ip, timestamps);
  return false;
}

function isPubkeyish(s: unknown): s is string {
  return typeof s === "string" && s.length >= 32 && s.length <= 64;
}

function isSigish(s: unknown): s is string {
  return typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(s);
}

function shortPk(s: string): string {
  return s.length > 8 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
}

function formatGiftAmount(lamports: number, token: string): string {
  if (!Number.isFinite(lamports)) return token || "token";
  if (token === "SOL") {
    const sol = lamports / 1e9;
    return `${sol.toLocaleString("en-AU", { maximumFractionDigits: 6 })} SOL`;
  }
  if (token === "USDC") {
    return `${(lamports / 1e6).toLocaleString("en-AU", { maximumFractionDigits: 6 })} USDC`;
  }
  const label = token.length > 12 ? shortPk(token) : token;
  return `${lamports} ${label}`;
}

function solscanTx(signature: string, network?: string): string {
  const url = `https://solscan.io/tx/${signature}`;
  return network === "devnet" ? `${url}?cluster=devnet` : url;
}

function logTime(): string {
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    dateStyle: "medium",
    timeStyle: "short",
    timeZoneName: "short",
  }).format(new Date());
}

// Register a new gift link (called after the sender funds it on-chain).
// Only the gift wallet's *public* key is stored — never the claim secret.
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "unknown";
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    await initDb();
    const { publicKey, sender, amountLamports, network, token } = (await req.json()) as {
      publicKey?: string; sender?: string; amountLamports?: number; network?: string; token?: string;
    };
    if (!isPubkeyish(publicKey) || !isPubkeyish(sender)) {
      return NextResponse.json({ error: "Invalid publicKey" }, { status: 400 });
    }
    const lamports = Number(amountLamports);
    if (!Number.isFinite(lamports) || lamports <= 0) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }
    const net = network === "devnet" ? "devnet" : "mainnet";
    const tok = token === "USDC" || (typeof token === "string" && token.length > 10) ? token : "SOL";
    await saveClaimLink({ publicKey, sender, amountLamports: lamports, network: net, token: tok });

    after(async () => {
      await notifyEvent({
        kind: "gift_created",
        emoji: "🎁",
        title: "Gift link created",
        fields: {
          sender,
          gift: publicKey,
          amount: String(lamports),
          token: tok,
          network: net,
        },
      }, { req });
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}

// Look up gift status by the gift wallet's public key.
export async function GET(req: NextRequest) {
  try {
    await initDb();
    const pk = req.nextUrl.searchParams.get("pk");
    if (!isPubkeyish(pk)) {
      return NextResponse.json({ error: "Invalid pk" }, { status: 400 });
    }
    const row = await getClaimLink(pk);
    if (!row) return NextResponse.json({ found: false });
    return NextResponse.json({
      found: true,
      status: row.status,
      amountLamports: Number(row.amount_lamports),
      token: (row as { token?: string }).token || "SOL",
      network: row.network,
      createdAt: row.created_at,
      claimedAt: row.claimed_at,
    });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}

// Mark a gift claimed (or reclaimed by the sender). Informational only —
// the sweep already happened on-chain, so no auth beyond rate limiting.
export async function PATCH(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "unknown";
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    await initDb();
    const { publicKey, claimedBy, reclaim, signature, network } = (await req.json()) as {
      publicKey?: string; claimedBy?: string; reclaim?: boolean; signature?: string; network?: string;
    };
    if (!isPubkeyish(publicKey) || !isPubkeyish(claimedBy)) {
      return NextResponse.json({ error: "Invalid publicKey" }, { status: 400 });
    }
    const sig = isSigish(signature) ? signature : undefined;
    const net = network === "devnet" ? "devnet" : "mainnet";
    const prior = await getClaimLink(publicKey);
    const updated = await markClaimLinkClaimed(publicKey, claimedBy, reclaim ? "reclaimed" : "claimed");

    // Fire-and-forget Telegram log. Never include the claim secret, claim URL,
    // credential IDs, or RPC URLs. Log even if the row was missing, so an
    // on-chain claim still shows up; skip repeats of an already-claimed row.
    const alreadyDone = prior?.status === "claimed" || prior?.status === "reclaimed";
    if (!reclaim && (updated || !alreadyDone)) {
      const token = (prior as { token?: string } | null)?.token || "SOL";
      const lamports = prior ? Number((prior as { amount_lamports?: number }).amount_lamports) : NaN;
      const sender = typeof prior?.sender === "string" ? prior.sender : undefined;
      after(async () => {
        try {
          await notifyEvent({
            kind: "gift_claimed",
            emoji: "🥳",
            title: "Gift claimed",
            fields: {
              amount: formatGiftAmount(lamports, token),
              claimedBy: shortPk(claimedBy),
              sender: sender ? shortPk(sender) : undefined,
              tx: sig ? solscanTx(sig, (prior as { network?: string } | null)?.network || net) : undefined,
              time: logTime(),
            },
          }, { req });
        } catch {
          /* never fail the claim */
        }
      });
    }
    return NextResponse.json({ ok: true, updated });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
