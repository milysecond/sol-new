/**
 * POST /api/tx/cosign — verify a user-signed transaction against its sealed
 * co-sign token, add the server's sponsor / ephemeral signatures, and broadcast
 * via mainnet RPC with preflight enabled.
 */
import { NextRequest, NextResponse } from "next/server";
import { sendRawTransactionMainnet, isRateLimitedMessage } from "@/lib/rpc-server";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { parseTxSendBody, txSendRateRules } from "@/lib/tx-send-input";
import { CosignError, cosignUserSignedTx } from "@/lib/cosign-token";

export const dynamic = "force-dynamic";

const MAX_COSIGN_TOKEN_LEN = 4096;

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
    console.error("[tx/cosign] rate-limit unavailable:", redactRpcError(e));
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

  const cosignToken = (body as Record<string, unknown>).cosignToken;
  if (typeof cosignToken !== "string" || cosignToken.length < 20 || cosignToken.length > MAX_COSIGN_TOKEN_LEN) {
    return NextResponse.json({ ok: false, error: "Missing co-sign token" }, { status: 400 });
  }

  let signedBase64: string;
  try {
    ({ signedBase64 } = await cosignUserSignedTx({
      txBase64: parsed.b64,
      cosignToken,
    }));
  } catch (e) {
    if (e instanceof CosignError) {
      console.warn("[tx/cosign] rejected:", e.status, e.message);
      return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    }
    console.error("[tx/cosign] cosign failed:", redactRpcError(e));
    return NextResponse.json({ ok: false, error: "Could not co-sign transaction" }, { status: 400 });
  }

  try {
    const signature = await sendRawTransactionMainnet(signedBase64, {
      skipPreflight: false,
      maxRetries: 3,
    });
    return NextResponse.json({ ok: true, signature });
  } catch (e) {
    const msg = redactRpcError(e);
    const busy = isRateLimitedMessage(msg);
    if (!busy) console.error("[tx/cosign] broadcast failed:", redactRpcError(e));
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
