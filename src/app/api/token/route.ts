import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { initDb, saveToken, getWalletTokens, getTokenByMint } from "@/lib/db";
import { notifyTokenLaunch, notifyEvent } from "@/lib/notify";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { validateTokenPost, type TokenPostInput } from "@/lib/token-input";
import { launchTypeLabel, parseLaunchType } from "@/lib/launch-type";
import { redactRpcError } from "@/lib/redact-error";
import { handleBrowserCurveCallback } from "@/lib/curve-launch-announce";

// Per-IP limit shared across Worker isolates (Turso-backed). Keyed on
// cf-connecting-ip, which clients cannot spoof.
const RATE_RULES = (ip: string) => [{ key: `token:save:${ip}`, limit: 5, windowSec: 60 }];

export async function POST(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  try {
    if (await hitRateLimits(RATE_RULES(ip))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
  } catch {
    // Rate-limit DB unreachable: saving would fail too; fall through.
  }

  try {
    await initDb();
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const invalid = validateTokenPost(body);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    const data = body as TokenPostInput;

    // Curve launches recorded by the server are announced by the server
    // (deduped by mint), so this browser callback only saves/announces once.
    const launchType = parseLaunchType(data.launchType);
    if (launchType === "curve" && data.mintAddress && data.network !== "devnet") {
      let serverOwned = false;
      try {
        serverOwned = await handleBrowserCurveCallback(data.mintAddress);
      } catch (e) {
        console.error("[api/token] curve callback check failed", e instanceof Error ? e.message : "error");
      }
      if (serverOwned) {
        const existing = await getTokenByMint(data.mintAddress).catch(() => null);
        const id = existing ? existing.id : await saveToken(data);
        return NextResponse.json({ ok: true, id: Number(id) });
      }
    }
    if (data.mintAddress) {
      // Legacy path: still announce, but never twice for the same mint.
      const existing = await getTokenByMint(data.mintAddress).catch(() => null);
      if (existing) return NextResponse.json({ ok: true, id: Number(existing.id) });
    }

    const id = await saveToken(data);

    // Keep notifications running after the response is sent. Without after(),
    // the Vercel function terminates as soon as we return — the Telegram
    // fetches were getting killed mid-flight (see runtime logs: we'd see
    // '[notify] Sending...' but never the success/error tail).
    after(async () => {
      try {
        await notifyTokenLaunch({
          name: data.name,
          symbol: data.symbol,
          description: data.description,
          imageUrl: data.imageUrl,
          metadataUri: data.metadataUri,
          mintAddress: data.mintAddress ?? "",
          network: data.network,
          launchType: parseLaunchType(data.launchType),
        });
      } catch (err) {
        console.error('[api/token] Notification failed:', err);
        await notifyEvent({
          kind: 'token_launch_notify_error',
          emoji: '⚠️',
          title: 'Public-channel notify failed',
          fields: { mint: data.mintAddress, error: String(err) },
        }, { req });
      }
      await notifyEvent({
        kind: 'token_launch',
        emoji: data.network === 'devnet' ? '🟡' : '🟢',
        title: `Token launched · ${launchTypeLabel(parseLaunchType(data.launchType))} (${data.network === 'devnet' ? 'test' : 'live'})`,
        fields: {
          name: data.name,
          symbol: data.symbol,
          mint: data.mintAddress,
          wallet: data.wallet,
          network: data.network,
          type: launchTypeLabel(parseLaunchType(data.launchType)),
          ip,
        },
      }, { req });
    });

    return NextResponse.json({ ok: true, id: Number(id) });
  } catch (e) {
    notifyEvent({
      kind: 'token_launch_error',
      emoji: '⚠️',
      title: 'Token save failed',
      fields: { ip, error: String(e) },
    }, { req });
    return NextResponse.json({ error: "Could not save token" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const wallet = req.nextUrl.searchParams.get("wallet");
    if (!wallet) return NextResponse.json({ error: "Missing wallet" }, { status: 400 });
    const result = await getWalletTokens(wallet);
    return NextResponse.json({ tokens: result.rows }, {
      headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" },
    });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
