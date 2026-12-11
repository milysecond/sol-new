import { NextRequest, NextResponse } from "next/server";
import { sendRawTransactionMainnet, isRateLimitedMessage } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { parseTxSendBody, txSendRateRules } from "@/lib/tx-send-input";

export const dynamic = "force-dynamic";

/**
 * POST /api/tx/send
 * { transaction: base64 signed tx, skipPreflight?: boolean }
 * Broadcasts via paid mainnet RPC pool with failover (avoids client 402/aex402).
 * Audit H-2: Turso-backed rate limits (RPC credit burn), strict input shape,
 * and no RPC URLs / API keys in error responses.
 */
export async function POST(req: NextRequest) {
  try {
    const over = await hitRateLimits(txSendRateRules(clientIpFrom(req.headers)));
    if (over) {
      return NextResponse.json(
        { ok: false, error: "Too many requests — slow down" },
        { status: 429, headers: { "Retry-After": String(over.windowSec <= 60 ? 30 : 300) } },
      );
    }
  } catch (e) {
    // The tx is already signed and this route moves no server funds, so a
    // rate-limit DB outage fails open (availability) — but never log URLs.
    console.error("[tx/send] rate-limit unavailable:", redactRpcError(e));
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = parseTxSendBody(body);
  if ("error" in parsed) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  try {
    const signature = await sendRawTransactionMainnet(parsed.b64, {
      skipPreflight: parsed.skipPreflight,
      maxRetries: 3,
    });
    return NextResponse.json({ ok: true, signature });
  } catch (e) {
    const msg = redactRpcError(e);
    const busy = isRateLimitedMessage(msg);
    if (!busy) console.error("[tx/send] broadcast failed:", redactRpcError(e));
    return NextResponse.json(
      {
        ok: false,
        error: busy
          ? "Network busy — try again in a few seconds"
          : redactRpcError(e, "Transaction broadcast failed"),
      },
      { status: busy ? 503 : 400 },
    );
  }
}
