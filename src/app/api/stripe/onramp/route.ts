import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  createCryptoOnrampSession,
  stripeConfigured,
  stripePublishableKey,
  type OnrampAsset,
} from "@/lib/stripe";
import { notifyEvent } from "@/lib/notify";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };


/** Turso-backed per-IP limit (audit M-2); fails open on a store error. */
async function rateLimited(ip: string): Promise<boolean> {
  try {
    return Boolean(await hitRateLimits([{ key: `stripe-onramp:ip:${ip}`, limit: 12, windowSec: 60 }]));
  } catch {
    return false;
  }
}

function clientIp(req: NextRequest): string | undefined {
  // Prefer Cloudflare's verified client IP over spoofable X-Forwarded-For.
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xf = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xf || undefined;
}

/** GET — whether Stripe crypto onramp is ready (secret key is enough for hosted redirect). */
export async function GET() {
  const configured = stripeConfigured();
  const pk = stripePublishableKey();
  return NextResponse.json(
    {
      ok: configured,
      configured,
      hasSecret: configured,
      hasPublishable: Boolean(pk),
      // Publishable keys are public by design; needed only for embedded widget.
      publishableKey: pk || null,
      mode: pk ? "embed_or_redirect" : "redirect",
    },
    { headers: noStore },
  );
}

/**
 * POST { wallet, amountUsd?, asset?: "usdc" | "sol" }
 * Creates a Stripe crypto onramp session locked to the Solana wallet.
 */
export async function POST(req: NextRequest) {
  const ip = clientIp(req) || "unknown";
  if (await rateLimited(clientIpFrom(req.headers))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  if (!stripeConfigured()) {
    return NextResponse.json({ error: "Stripe not configured" }, { status: 503 });
  }
  const pk = stripePublishableKey();

  const body = (await req.json().catch(() => ({}))) as {
    wallet?: string;
    amountUsd?: number | string;
    asset?: string;
  };

  const wallet = body.wallet?.trim() || "";
  try {
    new PublicKey(wallet);
  } catch {
    return NextResponse.json({ error: "Invalid Solana wallet" }, { status: 400 });
  }

  const asset: OnrampAsset = body.asset === "sol" ? "sol" : "usdc";

  let sourceAmountUsd: string | undefined;
  if (body.amountUsd != null && body.amountUsd !== "") {
    const n = Number(body.amountUsd);
    if (!Number.isFinite(n) || n < 5 || n > 10_000) {
      return NextResponse.json(
        { error: "Amount must be between $5 and $10,000 USD" },
        { status: 400 },
      );
    }
    sourceAmountUsd = n.toFixed(2);
  }

  try {
    // Do not send customer_ip_address by default. Stripe's pre-check rejects
    // anyone outside US/EU at mint time (including false CF edges / travel).
    // Hosted checkout re-validates in-browser; better to open the session and
    // let Stripe's UI handle geo than hard-fail sol.new for the whole world.
    const session = await createCryptoOnrampSession({
      wallet,
      sourceAmountUsd,
      asset,
      metadata: {
        wallet: wallet.slice(0, 44),
        source: "sol.new/get",
        client_ip: ip !== "unknown" ? ip.slice(0, 45) : "",
      },
    });

    notifyEvent({
      kind: "stripe_onramp_session",
      title: "Stripe crypto onramp session",
      fields: {
        wallet,
        sessionId: session.id,
        asset,
        amount: sourceAmountUsd || "user_picks",
        livemode: session.livemode ? "live" : "test",
      },
    }, { req }).catch(() => {});

    return NextResponse.json({
      ok: true,
      clientSecret: session.clientSecret,
      redirectUrl: session.redirectUrl,
      sessionId: session.id,
      status: session.status,
      livemode: session.livemode,
      publishableKey: pk || null,
      asset,
      wallet,
    });
  } catch (e) {
    const msg = redactRpcError(e, "Could not create onramp session");
    console.error("[stripe/onramp]", msg);
    const lower = msg.toLowerCase();
    const unsupportable =
      lower.includes("unsupportable") ||
      lower.includes("unsupported_country") ||
      lower.includes("unable to support") ||
      lower.includes("transactions in this country");
    return NextResponse.json(
      {
        error: unsupportable
          ? "Apple Pay / card is only available in the US and EU (not Hawaii). Receive SOL or USDC on-chain instead, or open checkout from a supported region."
          : msg,
        unsupportable,
        useBankDeposit: unsupportable,
      },
      { status: unsupportable ? 400 : 502 },
    );
  }
}
