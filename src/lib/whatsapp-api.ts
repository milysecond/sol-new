/**
 * Meta WhatsApp Cloud API (Graph API v21.0) client, webhook signature
 * verification (Web Crypto HMAC-SHA256), and inbound payload parsing.
 *
 * Workers-compatible: uses Web Crypto API (crypto.subtle) and native fetch.
 */

export const WHATSAPP_GRAPH_VERSION = "v21.0";
export const WHATSAPP_GRAPH_BASE = `https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}`;
export const WHATSAPP_MAX_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export function whatsappVerifyToken(): string {
  return process.env.WHATSAPP_VERIFY_TOKEN?.trim() || "";
}

export function whatsappAppSecret(): string {
  return process.env.WHATSAPP_APP_SECRET?.trim() || "";
}

export function whatsappAccessToken(): string {
  return process.env.WHATSAPP_ACCESS_TOKEN?.trim() || "";
}

export function whatsappPhoneNumberId(): string {
  return process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || "";
}

export function whatsappPublicNumber(): string {
  return normalizePhone(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "") || "";
}

export function whatsappSendConfigured(): boolean {
  return Boolean(whatsappAccessToken() && whatsappPhoneNumberId());
}

/** Normalize phone number to digits-only E.164 (no leading +), 7–15 digits. */
export function normalizePhone(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/[^\d]/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

/** Mask a phone number for safe UI display (e.g. "+61 •••• 1234"). */
export function maskPhone(phone: string): string {
  const digits = normalizePhone(phone);
  if (!digits) return "••••";
  if (digits.length <= 6) return `••••${digits.slice(-2)}`;
  const prefix = digits.slice(0, 2);
  const suffix = digits.slice(-4);
  return `+${prefix} •••• ${suffix}`;
}

/** Constant-time UTF-8 string comparison to prevent timing side-channels. */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/** Compute "sha256=<hex>" HMAC-SHA256 using Web Crypto (Workers-compatible). */
export async function computeWhatsAppSignature(rawBody: string, appSecret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  return `sha256=${bytesToHex(new Uint8Array(sigBuf))}`;
}

/** Verify Meta's X-Hub-Signature-256 header against raw request body. */
export async function verifyWhatsAppSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string,
): Promise<boolean> {
  if (!appSecret || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  if (!/^sha256=[0-9a-f]{64}$/i.test(trimmed)) return false;
  const expected = await computeWhatsAppSignature(rawBody, appSecret);
  return constantTimeEqual(expected, trimmed.toLowerCase());
}

export interface WhatsAppInboundMessage {
  messageId: string;
  from: string;
  profileName?: string;
  timestamp?: string;
  kind: "text" | "button" | "list" | "image" | "unsupported";
  text?: string;
  buttonId?: string;
  buttonTitle?: string;
  mediaId?: string;
  mimeType?: string;
  caption?: string;
}

/** Extract inbound user messages from a Meta WhatsApp Cloud API webhook payload. */
export function parseWhatsAppWebhook(payload: unknown): WhatsAppInboundMessage[] {
  if (!payload || typeof payload !== "object") return [];
  const root = payload as { entry?: unknown[] };
  if (!Array.isArray(root.entry)) return [];

  const out: WhatsAppInboundMessage[] = [];

  for (const entry of root.entry) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      const value = (change as { value?: Record<string, unknown> })?.value;
      if (!value || typeof value !== "object") continue;

      const contacts = Array.isArray(value.contacts)
        ? (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>)
        : [];
      const nameByWaId = new Map<string, string>();
      for (const c of contacts) {
        const waId = normalizePhone(c?.wa_id);
        const name = c?.profile?.name?.trim();
        if (waId && name) nameByWaId.set(waId, name);
      }

      const messages = Array.isArray(value.messages) ? value.messages : [];
      for (const rawMsg of messages) {
        const m = rawMsg as Record<string, unknown>;
        const messageId = typeof m.id === "string" ? m.id.trim() : "";
        const from = normalizePhone(m.from);
        if (!messageId || !from) continue;

        const base = {
          messageId,
          from,
          profileName: nameByWaId.get(from),
          timestamp: typeof m.timestamp === "string" ? m.timestamp : undefined,
        };

        const type = typeof m.type === "string" ? m.type : "";

        if (type === "text") {
          const textObj = m.text as { body?: string } | undefined;
          out.push({
            ...base,
            kind: "text",
            text: typeof textObj?.body === "string" ? textObj.body : "",
          });
        } else if (type === "interactive") {
          const interactive = m.interactive as {
            type?: string;
            button_reply?: { id?: string; title?: string };
            list_reply?: { id?: string; title?: string };
          } | undefined;
          if (interactive?.type === "button_reply" && interactive.button_reply?.id) {
            out.push({
              ...base,
              kind: "button",
              buttonId: String(interactive.button_reply.id),
              buttonTitle: interactive.button_reply.title ? String(interactive.button_reply.title) : undefined,
            });
          } else if (interactive?.type === "list_reply" && interactive.list_reply?.id) {
            out.push({
              ...base,
              kind: "list",
              buttonId: String(interactive.list_reply.id),
              buttonTitle: interactive.list_reply.title ? String(interactive.list_reply.title) : undefined,
            });
          } else {
            out.push({ ...base, kind: "unsupported" });
          }
        } else if (type === "image") {
          const img = m.image as { id?: string; mime_type?: string; caption?: string } | undefined;
          out.push({
            ...base,
            kind: "image",
            mediaId: typeof img?.id === "string" ? img.id : undefined,
            mimeType: typeof img?.mime_type === "string" ? img.mime_type : undefined,
            caption: typeof img?.caption === "string" ? img.caption : undefined,
            text: typeof img?.caption === "string" ? img.caption : undefined,
          });
        } else {
          out.push({ ...base, kind: "unsupported" });
        }
      }
    }
  }

  return out;
}

export interface WhatsAppReplyButton {
  id: string;
  title: string;
}

async function postGraphMessage(payload: Record<string, unknown>): Promise<{ ok: boolean; status: number; error?: string }> {
  const token = whatsappAccessToken();
  const phoneNumberId = whatsappPhoneNumberId();
  if (!token || !phoneNumberId) {
    return { ok: false, status: 503, error: "WhatsApp Cloud API credentials not configured" };
  }

  const res = await fetch(`${WHATSAPP_GRAPH_BASE}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { ok: false, status: res.status, error: errText.slice(0, 300) || `HTTP ${res.status}` };
  }
  return { ok: true, status: res.status };
}

/** Send a plain WhatsApp text message (with link preview enabled). */
export async function sendWhatsAppText(to: string, body: string): Promise<{ ok: boolean; status: number; error?: string }> {
  const recipient = normalizePhone(to);
  if (!recipient) return { ok: false, status: 400, error: "Invalid recipient phone" };
  return postGraphMessage({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "text",
    text: {
      preview_url: true,
      body: body.slice(0, 4096),
    },
  });
}

/** Send an interactive WhatsApp message with up to 3 quick-reply buttons (titles <= 20 chars). */
export async function sendWhatsAppButtons(
  to: string,
  body: string,
  buttons: WhatsAppReplyButton[],
): Promise<{ ok: boolean; status: number; error?: string }> {
  const recipient = normalizePhone(to);
  if (!recipient) return { ok: false, status: 400, error: "Invalid recipient phone" };
  const clamped = buttons.slice(0, 3).map((b) => ({
    type: "reply",
    reply: {
      id: b.id.slice(0, 256),
      title: b.title.trim().slice(0, 20),
    },
  }));
  if (clamped.length === 0) {
    return sendWhatsAppText(recipient, body);
  }
  return postGraphMessage({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: body.slice(0, 1024) },
      action: { buttons: clamped },
    },
  });
}

/** Download an inbound WhatsApp media image by mediaId (for token launch icons). */
export async function fetchWhatsAppMedia(
  mediaId: string,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const token = whatsappAccessToken();
  if (!token || !mediaId || !/^[A-Za-z0-9_-]{4,128}$/.test(mediaId)) return null;

  const metaRes = await fetch(`${WHATSAPP_GRAPH_BASE}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(12_000),
  });
  if (!metaRes.ok) return null;

  const meta = (await metaRes.json()) as { url?: string; mime_type?: string; file_size?: number };
  if (!meta.url) return null;
  if (typeof meta.file_size === "number" && meta.file_size > WHATSAPP_MAX_MEDIA_BYTES) return null;

  const dlRes = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!dlRes.ok) return null;

  const rawMime = (meta.mime_type || dlRes.headers.get("content-type") || "image/png")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const contentType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  if (!ALLOWED_IMAGE_MIME.has(contentType)) return null;

  const buf = new Uint8Array(await dlRes.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > WHATSAPP_MAX_MEDIA_BYTES) return null;

  return { bytes: buf, contentType };
}
