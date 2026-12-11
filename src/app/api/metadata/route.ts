import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { initDb, saveMetadata } from "@/lib/db";
import { notifyEvent } from "@/lib/notify";
import { redactRpcError } from "@/lib/redact-error";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";

const RATE_LIMIT = 10;
const WINDOW_MS = 60_000;

/** Turso-backed per-IP limit (audit M-2); fails closed on a store error. */
async function isRateLimited(ip: string): Promise<boolean> {
  try {
    return Boolean(await hitRateLimits([{ key: `metadata:ip:${ip}`, limit: RATE_LIMIT, windowSec: WINDOW_MS / 1000 }]));
  } catch {
    return true;
  }
}

export async function POST(req: NextRequest) {
  const ip = clientIpFrom(req.headers);
  if (await isRateLimited(ip)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const body = (await req.json()) as { name?: unknown; symbol?: unknown; creator?: unknown } & Record<string, unknown>;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (typeof body.name !== "string" || body.name.length === 0 || body.name.length > 200) {
      return NextResponse.json({ error: "Invalid name" }, { status: 400 });
    }
    if (typeof body.symbol !== "string" || body.symbol.length === 0 || body.symbol.length > 32) {
      return NextResponse.json({ error: "Invalid symbol" }, { status: 400 });
    }

    const json = JSON.stringify(body);
    if (json.length > 16 * 1024) {
      return NextResponse.json({ error: "Metadata too large (max 16KB)" }, { status: 413 });
    }

    await initDb();
    const id = crypto.randomBytes(8).toString("hex");
    const wallet = typeof body.creator === "string" ? body.creator : null;
    await saveMetadata(id, json, wallet);

    const origin = req.headers.get("x-forwarded-host")
      ? `https://${req.headers.get("x-forwarded-host")}`
      : new URL(req.url).origin;
    const uri = `${origin}/metadata/${id}.json`;

    notifyEvent({
      kind: "metadata_upload",
      emoji: "📝",
      title: "Metadata stored",
      fields: { id, name: body.name, symbol: body.symbol, ip, sizeBytes: json.length },
    }, { req });

    return NextResponse.json({ id, uri });
  } catch (e) {
    notifyEvent({
      kind: "metadata_upload_error",
      emoji: "⚠️",
      title: "Metadata store failed",
      fields: { ip, error: String(e) },
    }, { req });
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
