import { NextRequest, NextResponse } from "next/server";
import { initDb, listDueFairRaffles, type FairRaffleRow } from "@/lib/db";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { drawAndPayout, RaffleClaimError } from "@/lib/raffle-draw";
import { envVar } from "@/lib/env-var";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cron tick: auto-draw + payout due raffles.
 * Auth: Authorization: Bearer $RAFFLE_CRON_SECRET or ?secret=
 */
function authorized(req: NextRequest): boolean {
  const secret = envVar("RAFFLE_CRON_SECRET") || envVar("CRON_SECRET") || "";
  if (!secret) {
    // allow in dev if no secret set — still require header in production
    return process.env.NODE_ENV !== "production";
  }
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const q = req.nextUrl.searchParams.get("secret") || "";
  return bearer === secret || q === secret;
}

async function solanaEntropy(): Promise<{ slot: number; blockhash: string }> {
  const rpc = mainnetRpcUrl();
  const body = (method: string, params: unknown[] = []) =>
    fetch(rpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(12_000),
    }).then((r) => r.json() as Promise<{ result?: unknown; error?: { message: string } }>);

  const [slotRes, bhRes] = await Promise.all([
    body("getSlot", [{ commitment: "finalized" }]),
    body("getLatestBlockhash", [{ commitment: "finalized" }]),
  ]);
  if (slotRes.error) throw new Error(slotRes.error.message);
  if (bhRes.error) throw new Error(bhRes.error.message);
  const slot = Number(slotRes.result);
  const blockhash = (bhRes.result as { value?: { blockhash?: string } })?.value
    ?.blockhash;
  if (!Number.isFinite(slot) || !blockhash) throw new Error("entropy failed");
  return { slot, blockhash };
}

/** Audit P2-H1: drawAndPayout claims open → drawing atomically before paying. */
async function drawOne(raffle: FairRaffleRow) {
  try {
    const r = await drawAndPayout(raffle, { entropy: solanaEntropy, seedTag: "fair-raffle-v2-auto" });
    return {
      id: raffle.id,
      drawId: r.drawId,
      winner: r.winner,
      payoutSig: r.payoutSig,
      payoutPending: r.payoutPending,
      entryCount: r.entryCount,
    };
  } catch (e) {
    if (e instanceof RaffleClaimError) {
      return { id: raffle.id, skipped: true, reason: e.message };
    }
    throw e;
  }
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await initDb();
  const due = await listDueFairRaffles();
  const results = [];
  for (const r of due) {
    try {
      results.push(await drawOne(r));
    } catch (e) {
      results.push({
        id: r.id,
        error: redactRpcError(e),
      });
    }
  }
  return NextResponse.json({
    ok: true,
    processed: results.length,
    results,
  });
}

export async function POST(req: NextRequest) {
  return GET(req);
}
