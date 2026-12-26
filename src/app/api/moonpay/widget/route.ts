import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  buildMoonpayBuyUrl,
  buildMoonpaySellUrl,
  moonpayConfigured,
  moonpayIsTest,
} from "@/lib/moonpay";
import { redactRpcError } from "@/lib/redact-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** GET — is MoonPay ready? */
export async function GET() {
  return NextResponse.json(
    {
      ok: moonpayConfigured(),
      configured: moonpayConfigured(),
      testMode: moonpayConfigured() ? moonpayIsTest() : null,
      supportsAustralia: true,
      supportsOffRamp: true,
    },
    { headers: noStore },
  );
}

function isSolanaKey(wallet: string): boolean {
  try {
    new PublicKey(wallet);
    return wallet.length >= 32 && wallet.length <= 44;
  } catch {
    return false;
  }
}

/**
 * POST { wallet, mode?: "buy"|"sell", asset?: "SOL"|"USDC", fiatAmount?, amount?, fiatCurrency?, email? }
 * buy (default): signed MoonPay Hosted buy URL (AUD + Apple Pay friendly).
 * sell: signed MoonPay Hosted off-ramp URL; wallet is the refundWalletAddress.
 *   amount = crypto amount to sell (optional).
 */
export async function POST(req: NextRequest) {
  if (!moonpayConfigured()) {
    return NextResponse.json({ error: "MoonPay not configured" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    wallet?: string;
    mode?: string;
    asset?: string;
    fiatAmount?: number | string;
    amount?: number | string;
    fiatCurrency?: string;
    email?: string;
  };

  const modeRaw = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "buy";
  if (modeRaw !== "buy" && modeRaw !== "sell") {
    return NextResponse.json({ error: "mode must be \"buy\" or \"sell\"" }, { status: 400 });
  }
  const mode = modeRaw as "buy" | "sell";

  const wallet = body.wallet?.trim() || "";
  if (!isSolanaKey(wallet)) {
    return NextResponse.json({ error: "Invalid Solana wallet" }, { status: 400 });
  }

  const asset = body.asset?.toUpperCase() === "USDC" ? "USDC" : "SOL";
  const fiatCurrency = body.fiatCurrency?.trim().toUpperCase() || "AUD";
  if (!/^[A-Z]{3}$/.test(fiatCurrency)) {
    return NextResponse.json({ error: "Invalid fiat currency" }, { status: 400 });
  }
  const email = body.email?.trim() || undefined;
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }

  const origin =
    req.headers.get("origin") ||
    (req.headers.get("x-forwarded-host")
      ? `https://${req.headers.get("x-forwarded-host")}`
      : "https://sol.new");

  if (mode === "sell") {
    let amount: number | undefined;
    if (body.amount != null && body.amount !== "") {
      const n = Number(body.amount);
      if (!Number.isFinite(n) || n <= 0 || n > 1_000_000_000) {
        return NextResponse.json({ error: "Amount must be a positive number" }, { status: 400 });
      }
      amount = n;
    }
    try {
      const { url, testMode } = buildMoonpaySellUrl({
        wallet,
        asset,
        amount,
        fiatCurrency,
        redirectURL: `${origin}/get?moonpay=sold`,
        email,
      });
      return NextResponse.json({
        ok: true,
        widgetUrl: url,
        provider: "moonpay",
        mode: "sell",
        testMode,
        asset,
        wallet,
      });
    } catch (e) {
      const msg = redactRpcError(e, "Could not create MoonPay URL");
      console.error("[moonpay/widget]", msg);
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  let fiatAmount: number | undefined;
  if (body.fiatAmount != null && body.fiatAmount !== "") {
    const n = Number(body.fiatAmount);
    if (!Number.isFinite(n) || n < 5 || n > 50_000) {
      return NextResponse.json({ error: "Amount must be between 5 and 50000" }, { status: 400 });
    }
    fiatAmount = n;
  }

  try {
    const { url, testMode } = buildMoonpayBuyUrl({
      wallet,
      asset,
      fiatAmount,
      fiatCurrency,
      redirectURL: `${origin}/get?moonpay=done`,
      email,
    });

    return NextResponse.json({
      ok: true,
      widgetUrl: url,
      provider: "moonpay",
      testMode,
      asset,
      wallet,
    });
  } catch (e) {
    const msg = redactRpcError(e, "Could not create MoonPay URL");
    console.error("[moonpay/widget]", msg);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
