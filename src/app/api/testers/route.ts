import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  insertTesterSubmission,
  listTesterSubmissions,
  recentTesterDuplicate,
  getTesterVideo,
} from "@/lib/testers-db";
import {
  VIDEO_KEY_RE,
  normalizeEmail,
  normalizeFeedback,
  normalizeVideoUrl,
  normalizeWallet,
  normalizeXHandle,
} from "@/lib/testers";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { redactRpcError } from "@/lib/redact-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = {
  passkeyWallet?: unknown;
  rewardWallet?: unknown;
  email?: unknown;
  xHandle?: unknown;
  feedback?: unknown;
  videoUrl?: unknown;
  videoFileKey?: unknown;
  /** Whether we may tag the tester publicly on X to say thanks (optional for old clients). */
  canTagOnX?: unknown;
  /** Honeypot — bots fill this; real users leave empty. */
  website?: unknown;
};

function tagLabel(v: number | null): string {
  return v == null ? "not answered" : v ? "yes" : "no";
}

function originFrom(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "sol.new";
  return `https://${host}`;
}

async function notifySubmission(req: NextRequest, s: {
  id: string; passkey_wallet: string; reward_wallet: string; email: string; x_handle: string;
  feedback: string; video_url: string | null; video_file_key: string | null; can_tag_on_x: number | null;
}) {
  const video = s.video_url || (s.video_file_key ? `${originFrom(req)}/api/testers/video/${s.video_file_key.slice("testers/".length)}` : "");
  try {
    await notifyEvent(
      {
        kind: "tester_submission",
        emoji: "🧪",
        title: "New /testers submission",
        fields: {
          id: s.id,
          passkey: s.passkey_wallet,
          reward: s.reward_wallet,
          email: s.email,
          x: s.x_handle,
          canTagOnX: tagLabel(s.can_tag_on_x),
          video,
          feedback: s.feedback.slice(0, 300),
        },
      },
      { req },
    );
  } catch {
    /* non-fatal */
  }
  // Optional email alert, only when both RESEND_API_KEY and TESTERS_NOTIFY_EMAIL are set.
  const to = process.env.TESTERS_NOTIFY_EMAIL;
  if (to && process.env.RESEND_API_KEY) {
    try {
      const { sendEmail } = await import("@/lib/resend");
      const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const lines = [
        ["Submission", s.id],
        ["Passkey wallet", s.passkey_wallet],
        ["Reward wallet", s.reward_wallet],
        ["Email", s.email],
        ["X", s.x_handle],
        ["Can tag on X", tagLabel(s.can_tag_on_x)],
        ["Video", video],
      ];
      await sendEmail({
        to,
        subject: `New sol.new tester submission from ${s.x_handle}`,
        html:
          lines.map(([k, v]) => `<p><b>${esc(k)}:</b> ${esc(v)}</p>`).join("") +
          `<p><b>Feedback:</b></p><pre style="white-space:pre-wrap">${esc(s.feedback)}</pre>`,
        text: lines.map(([k, v]) => `${k}: ${v}`).join("\n") + `\n\nFeedback:\n${s.feedback}`,
        replyTo: s.email,
      });
    } catch {
      /* non-fatal */
    }
  }
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimits([ipRule(req.headers, "testers", 8, 60 * 60)], {
    message: "Too many submissions. Please try again later.",
  });
  if (limited) return limited;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Honeypot: pretend success without storing.
  if (typeof body.website === "string" && body.website.trim()) {
    return NextResponse.json({ ok: true, id: crypto.randomUUID() });
  }

  const errors: Record<string, string> = {};
  const passkeyWallet = normalizeWallet(body.passkeyWallet);
  if (!passkeyWallet) errors.passkeyWallet = "Enter a valid Solana passkey wallet address.";
  const rewardWallet = normalizeWallet(body.rewardWallet);
  if (!rewardWallet) errors.rewardWallet = "Enter a valid Solana reward wallet address.";
  const email = normalizeEmail(body.email);
  if (!email) errors.email = "Enter a valid email address.";
  const xHandle = normalizeXHandle(body.xHandle);
  if (!xHandle) errors.xHandle = "Enter a valid X handle (e.g. @yourname).";
  const feedback = normalizeFeedback(body.feedback);
  if (!feedback) errors.feedback = "Tell us a little about your testing (3–4000 characters).";

  const rawVideoUrl = typeof body.videoUrl === "string" ? body.videoUrl.trim() : "";
  const videoUrl = rawVideoUrl ? normalizeVideoUrl(rawVideoUrl) : null;
  if (rawVideoUrl && !videoUrl) errors.videoUrl = "Enter a valid video link starting with https://.";

  const rawKey = typeof body.videoFileKey === "string" ? body.videoFileKey.trim() : "";
  let videoFileKey: string | null = null;
  if (rawKey) {
    if (!VIDEO_KEY_RE.test(rawKey)) errors.videoFileKey = "That uploaded video is not valid. Please upload it again.";
    else videoFileKey = rawKey;
  }
  let canTagOnX: boolean | null = null;
  if (body.canTagOnX !== undefined && body.canTagOnX !== null) {
    if (typeof body.canTagOnX === "boolean") canTagOnX = body.canTagOnX;
    else errors.canTagOnX = "Please answer whether we can tag you on X.";
  }

  if (!videoUrl && !videoFileKey && !errors.videoUrl && !errors.videoFileKey) {
    errors.video = "Add a video link or upload your testing video.";
  }

  if (Object.keys(errors).length) {
    return NextResponse.json({ error: Object.values(errors)[0], errors }, { status: 400 });
  }

  try {
    if (videoFileKey) {
      const stored = await getTesterVideo(videoFileKey);
      if (!stored) {
        return NextResponse.json(
          { error: "We couldn't find your uploaded video. Please upload it again.", errors: { videoFileKey: "missing" } },
          { status: 400 },
        );
      }
      try {
        const { env } = await getCloudflareContext({ async: true });
        const head = await env.IMAGES_BUCKET.head(videoFileKey);
        if (!head) {
          return NextResponse.json(
            { error: "We couldn't find your uploaded video. Please upload it again.", errors: { videoFileKey: "missing" } },
            { status: 400 },
          );
        }
      } catch {
        /* R2 head unavailable in this runtime — DB record is enough */
      }
    }

    const dup = await recentTesterDuplicate(email!, passkeyWallet!);
    if (dup) {
      return NextResponse.json(
        { error: "You've already sent a tester submission in the last 24 hours. Thanks!", id: dup, duplicate: true },
        { status: 409 },
      );
    }

    const id = crypto.randomUUID();
    const row = {
      id,
      passkey_wallet: passkeyWallet!,
      reward_wallet: rewardWallet!,
      email: email!,
      x_handle: xHandle!,
      feedback: feedback!,
      video_url: videoUrl,
      video_file_key: videoFileKey,
      can_tag_on_x: canTagOnX === null ? null : canTagOnX ? 1 : 0,
      user_agent: (req.headers.get("user-agent") || "").slice(0, 400) || null,
    };
    await insertTesterSubmission(row);
    // Await both alerts (settled) so Workers doesn't cancel them after the response.
    await Promise.allSettled([notifySubmission(req, row), sendTesterWebhook(row, originFrom(req))]);
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    console.error("[testers] submit failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: redactRpcError(e, "Could not save your submission. Please try again.") }, { status: 500 });
  }
}

/**
 * Signed webhook for new tester submissions. Only runs when both
 * TESTERS_WEBHOOK_URL and TESTERS_WEBHOOK_SECRET are set (Worker secrets).
 * Stripe-style signature: x-solnew-signature: t=<unix>,v1=<hex HMAC-SHA256(`${t}.${body}`)> .
 * Never throws.
 */
async function sendTesterWebhook(s: {
  id: string; passkey_wallet: string; reward_wallet: string; email: string; x_handle: string;
  feedback: string; video_url: string | null; video_file_key: string | null; can_tag_on_x: number | null;
}, origin: string): Promise<void> {
  const url = process.env.TESTERS_WEBHOOK_URL;
  const secret = process.env.TESTERS_WEBHOOK_SECRET;
  if (!url || !secret) return;
  try {
    const videoUrl =
      s.video_url ||
      (s.video_file_key ? `${origin}/api/testers/video/${s.video_file_key.replace(/^testers\//, "")}` : null);
    const body = JSON.stringify({
      id: s.id,
      passkey_wallet: s.passkey_wallet,
      reward_wallet: s.reward_wallet,
      email: s.email,
      x_handle: s.x_handle,
      feedback: s.feedback,
      video_url: videoUrl,
      canTagOnX: s.can_tag_on_x == null ? null : Boolean(s.can_tag_on_x),
      created_at: new Date().toISOString(),
    });
    const t = Math.floor(Date.now() / 1000);
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${body}`));
    const v1 = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-solnew-signature": `t=${t},v1=${v1}` },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn("[testers] webhook status", res.status);
  } catch (e) {
    console.warn("[testers] webhook failed", e instanceof Error ? e.name : "error");
  }
}

/** Admin: list submissions. Requires the existing x-admin-secret header (ADMIN_SECRET). */
export async function GET(req: NextRequest) {
  const secret = req.headers.get("x-admin-secret");
  if (!process.env.ADMIN_SECRET || !secret || secret !== process.env.ADMIN_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const limit = Number(new URL(req.url).searchParams.get("limit") || 200);
    const origin = originFrom(req);
    const rows = await listTesterSubmissions(Number.isFinite(limit) ? limit : 200);
    return NextResponse.json({
      count: rows.length,
      submissions: rows.map((r) => ({
        ...r,
        uploaded_video_url: r.video_file_key ? `${origin}/api/testers/video/${r.video_file_key.replace(/^testers\//, "")}` : null,
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
