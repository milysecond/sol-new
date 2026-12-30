/**
 * Bot check for sponsored (free) Curve launches, enforced server-side in
 * /api/curve/build (and its legacy alias /api/create-dbc-pool).
 *
 * Primary: Cloudflare Turnstile token (body.turnstileToken), verified with
 * siteverify. Requires success, action "curve_launch", and an approved hostname.
 *
 * Fallback: proof-of-work (body.pow). Used only when the Turnstile widget
 * cannot run. The iOS app's WKWebView cancels every non-sol.new http(s)
 * navigation in decidePolicyFor, including subframe loads (it never checks
 * targetFrame.isMainFrame), and opens them in Safari, so the Turnstile
 * challenge frame cannot load there. The challenge is HMAC-signed by the
 * server, bound to the creator wallet, expires after 5 minutes and can be
 * redeemed once. Fallback launches are capped at POW_GLOBAL_DAILY_CAP per UTC
 * day across all users and POW_IP_DAILY_CAP per IP per UTC day.
 *
 * Self-funded launches never call this.
 */
import { NextResponse } from "next/server";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { hitRateLimits } from "@/lib/rate-limit";

export const TURNSTILE_ACTION = "curve_launch";
export const POW_DIFFICULTY_BITS = 18;
const POW_TTL_SEC = 300;
export const POW_GLOBAL_DAILY_CAP = 5;
export const POW_IP_DAILY_CAP = 1;

const PROD_HOSTNAMES = new Set(["sol.new", "www.sol.new"]);

function env(name: string): string {
  return (process.env[name] || "").trim();
}

export function turnstileSiteKey(): string {
  return env("NEXT_PUBLIC_TURNSTILE_SITE_KEY");
}

function expectedHostnames(): Set<string> {
  const raw = env("TURNSTILE_HOSTNAMES");
  if (!raw) return PROD_HOSTNAMES;
  return new Set(raw.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
}

function reject(error: string, code: string, status = 403) {
  return NextResponse.json({ ok: false, error, code, botCheck: "required" }, { status });
}

export async function verifyTurnstileToken(
  token: unknown,
  ip: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const secret = env("TURNSTILE_SECRET");
  if (!secret) return { ok: false, reason: "not_configured" };
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return { ok: false, reason: "missing" };
  let result: { success?: boolean; action?: string; hostname?: string; "error-codes"?: string[] };
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return { ok: false, reason: "siteverify_" + r.status };
    result = (await r.json()) as typeof result;
  } catch {
    return { ok: false, reason: "siteverify_unreachable" };
  }
  if (result.success !== true) return { ok: false, reason: (result["error-codes"] || []).join(",") || "failed" };
  if (result.action !== TURNSTILE_ACTION) return { ok: false, reason: "action_mismatch" };
  if (!expectedHostnames().has(String(result.hostname || "").toLowerCase())) return { ok: false, reason: "hostname_mismatch" };
  return { ok: true };
}

// ---------- proof-of-work fallback ----------

function powKey(): string {
  return env("TURNSTILE_SECRET") || env("MAGIC_LINK_SECRET") || "";
}

function sign(payload: string): string {
  return createHmac("sha256", powKey()).update(payload).digest("base64url");
}

export function issuePowChallenge(owner: string, nowSec = Math.floor(Date.now() / 1000)) {
  const nonce = randomBytes(16).toString("base64url");
  const exp = nowSec + POW_TTL_SEC;
  const payload = `${nonce}.${exp}.${owner}.${POW_DIFFICULTY_BITS}`;
  return { challenge: `${nonce}.${exp}.${POW_DIFFICULTY_BITS}.${sign(payload)}`, difficulty: POW_DIFFICULTY_BITS, expiresAt: exp };
}

function leadingZeroBits(buf: Buffer): number {
  let bits = 0;
  for (const b of buf) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    for (let i = 7; i >= 0; i--) {
      if ((b >> i) & 1) return bits;
      bits++;
    }
  }
  return bits;
}

let powTable: Promise<void> | null = null;
function ensurePowTable() {
  powTable ??= db
    .execute(
      `CREATE TABLE IF NOT EXISTS launch_pow_used (
        nonce TEXT PRIMARY KEY,
        used_at INTEGER NOT NULL
      )`,
    )
    .then(() => undefined)
    .catch((e) => {
      powTable = null;
      throw e;
    });
  return powTable;
}

export async function verifyPowSolution(
  pow: unknown,
  owner: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!powKey()) return { ok: false, reason: "not_configured" };
  if (!pow || typeof pow !== "object") return { ok: false, reason: "missing" };
  const { challenge, solution } = pow as { challenge?: unknown; solution?: unknown };
  if (typeof challenge !== "string" || typeof solution !== "string" || solution.length > 64) return { ok: false, reason: "malformed" };
  const parts = challenge.split(".");
  if (parts.length !== 4) return { ok: false, reason: "malformed" };
  const [nonce, expRaw, bitsRaw, mac] = parts as [string, string, string, string];
  const exp = Number(expRaw);
  const bits = Number(bitsRaw);
  if (!Number.isFinite(exp) || bits !== POW_DIFFICULTY_BITS) return { ok: false, reason: "malformed" };
  const expected = Buffer.from(sign(`${nonce}.${exp}.${owner}.${bits}`));
  const got = Buffer.from(mac);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return { ok: false, reason: "bad_signature" };
  if (nowSec > exp) return { ok: false, reason: "expired" };
  const { createHash } = await import("node:crypto");
  const digest = createHash("sha256").update(`${challenge}:${solution}`).digest();
  if (leadingZeroBits(digest) < bits) return { ok: false, reason: "insufficient_work" };
  try {
    await ensurePowTable();
    const r = await db.execute({
      sql: "INSERT INTO launch_pow_used (nonce, used_at) VALUES (?, ?) ON CONFLICT(nonce) DO NOTHING",
      args: [nonce, nowSec],
    });
    if (Number(r.rowsAffected ?? 0) === 0) return { ok: false, reason: "replayed" };
    if (Math.random() < 0.05) {
      void db.execute({ sql: "DELETE FROM launch_pow_used WHERE used_at < ?", args: [nowSec - 86_400] }).catch(() => {});
    }
  } catch {
    return { ok: false, reason: "store_unavailable" };
  }
  return { ok: true };
}

/**
 * Returns null when the sponsored launch may proceed, otherwise the error response.
 * Fails closed: missing secret, bad token, wrong action or wrong hostname all reject.
 */
export async function enforceSponsoredBotCheck(
  body: Record<string, unknown>,
  owner: string,
  ip: string,
): Promise<NextResponse | null> {
  if (!env("TURNSTILE_SECRET")) {
    console.error("[bot-check] TURNSTILE_SECRET missing; rejecting sponsored launch");
    return reject("Free launches are temporarily unavailable. Try again later.", "bot_check_unavailable", 503);
  }
  if (body.turnstileToken !== undefined && body.turnstileToken !== null && body.turnstileToken !== "") {
    const v = await verifyTurnstileToken(body.turnstileToken, ip);
    if (v.ok) return null;
    console.warn("[bot-check] turnstile rejected:", v.reason);
    return reject("Bot check failed. Please try again.", "bot_check_failed");
  }
  if (body.pow !== undefined && body.pow !== null) {
    const v = await verifyPowSolution(body.pow, owner);
    if (!v.ok) {
      console.warn("[bot-check] proof-of-work rejected:", v.reason);
      return reject("Bot check failed. Please try again.", "bot_check_failed");
    }
    try {
      const ipKey = ip && ip !== "unknown" ? ip : "no-cf-ip";
      const over = await hitRateLimits([
        { key: "curve:pow:ip:" + ipKey, limit: POW_IP_DAILY_CAP, windowSec: 86_400 },
        { key: "curve:pow:global", limit: POW_GLOBAL_DAILY_CAP, windowSec: 86_400 },
      ]);
      if (over) {
        console.warn("[bot-check] proof-of-work fallback cap reached:", over.key.startsWith("curve:pow:ip:") ? "ip" : "global");
        return reject(
          "The backup bot check for free launches is used up for today. Open sol.new in a browser to launch for free, or try again tomorrow.",
          "bot_check_fallback_exhausted",
          429,
        );
      }
    } catch {
      return reject("Free launches are temporarily unavailable. Try again later.", "bot_check_unavailable", 503);
    }
    console.log("[bot-check] sponsored launch passed proof-of-work fallback");
    return null;
  }
  return reject("Please complete the bot check to launch for free.", "bot_check_required");
}
