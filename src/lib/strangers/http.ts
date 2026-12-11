/**
 * Shared plumbing for /api/strangers/* routes: session headers, JSON bodies,
 * rate limits and error mapping.
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { clientIpFrom, hitRateLimits, type RateRule } from "@/lib/rate-limit";
import { StrangersError, type StrangersDb } from "@/lib/strangers/core";

export const strangersDb: StrangersDb = db;

export const SESSION_ID_HEADER = "x-strangers-id";
export const SESSION_TOKEN_HEADER = "x-strangers-token";
const MAX_BODY_BYTES = 32_000;

export type Creds = { sessionId: string | null; sessionToken: string | null };

export function credsFrom(req: NextRequest): Creds {
  return {
    sessionId: req.headers.get(SESSION_ID_HEADER)?.trim() || null,
    sessionToken: req.headers.get(SESSION_TOKEN_HEADER)?.trim() || null,
  };
}

export async function jsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES) throw new StrangersError("Request too large.", 413, "too_large");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new StrangersError("Request too large.", 413, "too_large");
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    throw new StrangersError("Bad JSON.", 400, "bad_json");
  }
}

/**
 * Per-IP and per-session fixed windows. `perIp`/`perSession` are hits per
 * minute. Fails open: a rate-limit store hiccup shouldn't kill a chat.
 */
export async function limit(req: NextRequest, action: string, perIp: number, perSession?: number, creds?: Creds) {
  const ip = clientIpFrom(req.headers);
  const rules: RateRule[] = [{ key: `strangers:${action}:ip:${ip}`, limit: perIp, windowSec: 60 }];
  if (perSession && creds?.sessionId) {
    rules.push({ key: `strangers:${action}:s:${creds.sessionId}`, limit: perSession, windowSec: 60 });
  }
  let over: RateRule | null = null;
  try {
    over = await hitRateLimits(rules);
  } catch {
    over = null;
  }
  if (over) throw new StrangersError("Slow down a little.", 429, "rate_limited");
}

const NO_STORE = { "Cache-Control": "no-store" };

export function ok(data: Record<string, unknown>) {
  return NextResponse.json({ ok: true, ...data }, { headers: NO_STORE });
}

export async function handle(fn: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof StrangersError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status, headers: NO_STORE });
    }
    console.error("[strangers]", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { ok: false, error: "Chat is busy. Try again.", code: "server" },
      { status: 500, headers: NO_STORE },
    );
  }
}
