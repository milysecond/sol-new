/**
 * Bot check for token launches, enforced server-side on every launch build
 * route (sponsored and self-funded): /api/curve/build (+ legacy alias
 * /api/create-dbc-pool), /api/create/build (Flat), /api/fair/launch,
 * /api/launch/create (pump.fun / Bags) and /api/create/vanity/sign (mint
 * co-signature for launches the browser builds itself).
 *
 * Cloudflare Turnstile token (body.turnstileToken), verified with siteverify.
 * Requires success, the action for that launch surface, and an approved
 * hostname (sol.new / www.sol.new). Turnstile tokens are single-use: a second
 * siteverify of the same token fails with timeout-or-duplicate.
 *
 * The proof-of-work fallback from the first version is no longer accepted,
 * because a script can solve it. If the widget cannot run (for example an
 * older iOS app build), the UI asks the user to open sol.new in a browser.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { clientIpFrom } from "@/lib/rate-limit";

export const TURNSTILE_ACTION = "curve_launch";
export const LAUNCH_ACTIONS = {
  curve: "curve_launch",
  flat: "flat_launch",
  fair: "fair_launch",
  pump: "pump_launch",
  vanity: "vanity_launch",
} as const;
export type LaunchAction = (typeof LAUNCH_ACTIONS)[keyof typeof LAUNCH_ACTIONS];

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
  action: string = TURNSTILE_ACTION,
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
  if (result.action !== action) return { ok: false, reason: "action_mismatch" };
  if (!expectedHostnames().has(String(result.hostname || "").toLowerCase())) return { ok: false, reason: "hostname_mismatch" };
  return { ok: true };
}

/**
 * Returns null when the launch may proceed, otherwise the error response.
 * Fails closed: missing secret, missing/bad token, proof-of-work, wrong action
 * or wrong hostname all reject.
 */
export async function enforceLaunchBotCheck(
  body: Record<string, unknown>,
  ip: string,
  action: LaunchAction,
): Promise<NextResponse | null> {
  if (!env("TURNSTILE_SECRET")) {
    console.error("[bot-check] TURNSTILE_SECRET missing; rejecting launch");
    return reject("Launches are temporarily unavailable. Try again later.", "bot_check_unavailable", 503);
  }
  const token = body.turnstileToken;
  if (typeof token !== "string" || token === "") {
    if (body.pow !== undefined && body.pow !== null) {
      console.warn("[bot-check] proof-of-work fallback rejected (no longer accepted)", action);
    }
    return reject("Please complete the bot check on sol.new to launch.", "bot_check_required");
  }
  const v = await verifyTurnstileToken(token, ip, action);
  if (v.ok) return null;
  console.warn("[bot-check] turnstile rejected:", action, v.reason);
  if (v.reason === "siteverify_unreachable" || v.reason.startsWith("siteverify_")) {
    return reject("The bot check is temporarily unavailable. Try again later.", "bot_check_unavailable", 503);
  }
  return reject("Bot check failed. Please try again.", "bot_check_failed");
}

/**
 * Route helper: reads nothing from the request except headers; pass the parsed body.
 */
export async function enforceLaunchBotCheckForRequest(
  req: { headers: Headers },
  body: Record<string, unknown>,
  action: LaunchAction,
): Promise<NextResponse | null> {
  return enforceLaunchBotCheck(body, clientIpFrom(req.headers), action);
}

// ---------- vanity reservations (browser-built launches) ----------

let vanityTable: Promise<void> | null = null;
function ensureVanityBotTable() {
  vanityTable ??= db
    .execute(
      `CREATE TABLE IF NOT EXISTS launch_bot_reservations (
        reservation_id TEXT PRIMARY KEY,
        passed_at INTEGER NOT NULL
      )`,
    )
    .then(() => undefined)
    .catch((e) => {
      vanityTable = null;
      throw e;
    });
  return vanityTable;
}

/**
 * Mint co-signature for a browser-built launch. The Turnstile token is checked
 * once per reservation; later signatures for the same reservation (Genesis runs
 * several transactions) are allowed without a new token. A reservation id is an
 * unguessable server-issued id, so this cannot be reused for another launch.
 */
export async function enforceVanitySignBotCheck(
  req: { headers: Headers },
  body: Record<string, unknown>,
  reservationId: string,
): Promise<NextResponse | null> {
  try {
    await ensureVanityBotTable();
    const r = await db.execute({
      sql: "SELECT 1 FROM launch_bot_reservations WHERE reservation_id = ? LIMIT 1",
      args: [reservationId],
    });
    if (r.rows.length > 0) return null;
  } catch {
    return reject("Launches are temporarily unavailable. Try again later.", "bot_check_unavailable", 503);
  }
  const denied = await enforceLaunchBotCheckForRequest(req, body, LAUNCH_ACTIONS.vanity);
  if (denied) return denied;
  await db
    .execute({
      sql: "INSERT INTO launch_bot_reservations (reservation_id, passed_at) VALUES (?, ?) ON CONFLICT(reservation_id) DO NOTHING",
      args: [reservationId, Math.floor(Date.now() / 1000)],
    })
    .catch(() => {});
  return null;
}
