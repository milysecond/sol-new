import { verifyVibedSignature } from "@/lib/vibed";
import {
  beginEvent,
  finishEvent,
  getCardById,
  insertCard,
  updateCardFields,
  vibedWebhookSecret,
} from "@/lib/vibed-server";

export const dynamic = "force-dynamic";

type VibedEvent = {
  id?: string;
  type?: string;
  data?: Record<string, unknown> & { card_id?: string; client_ref?: string };
};

const noStore = { "Cache-Control": "no-store" };
const ok = (body: Record<string, unknown> = { ok: true }) => Response.json(body, { headers: noStore });

/**
 * Vibed webhook: register https://sol.new/api/vibed/webhook on vibed.cards/developers.
 * X-Vibed-Signature = hex HMAC-SHA256(raw body, VIBED_WEBHOOK_SECRET). Events are
 * retried with the same id, so handled ids are skipped (vibed_events).
 */
export async function POST(req: Request) {
  const secret = vibedWebhookSecret();
  const raw = new Uint8Array(await req.arrayBuffer());
  // No secret yet → nothing can be verified → 401 like any bad signature (Vibed retries later).
  const valid = !!secret && (await verifyVibedSignature(raw, req.headers.get("x-vibed-signature"), secret));
  if (!valid) return Response.json({ error: "Bad signature" }, { status: 401, headers: noStore });

  let evt: VibedEvent;
  try {
    evt = JSON.parse(new TextDecoder().decode(raw)) as VibedEvent;
  } catch {
    return Response.json({ error: "Bad JSON" }, { status: 400, headers: noStore });
  }
  const id = typeof evt.id === "string" ? evt.id : "";
  const type = typeof evt.type === "string" ? evt.type : "";
  if (!id || !type) return Response.json({ error: "Bad event" }, { status: 400, headers: noStore });

  if ((await beginEvent(id, type)) === "done") return ok({ ok: true, duplicate: true });

  const d = evt.data ?? {};
  const cardId = typeof d.card_id === "string" ? d.card_id : null;
  const nowSec = Math.floor(Date.now() / 1000);

  try {
    if (cardId) {
      const row = await getCardById(cardId);
      switch (type) {
        case "card.issued": {
          // client_ref is the sol.new wallet that asked for the card.
          if (!row && typeof d.client_ref === "string" && d.client_ref) {
            await insertCard(d.client_ref, { id: cardId, status: d.status ?? "active", first_topup_min_usd: d.first_topup_min_usd });
          } else if (row) {
            await updateCardFields(cardId, { status: String(d.status ?? "active") });
          }
          break;
        }
        case "card.failed":
          if (row) await updateCardFields(cardId, { status: "failed", activation_pending: 0 });
          break;
        case "card.transaction":
          if (row) {
            await updateCardFields(cardId, {
              ...(typeof d.balance_usd === "number" ? { balance_usd: d.balance_usd } : {}),
              ...(typeof d.last4 === "string" ? { last4: d.last4 } : {}),
            });
          }
          break;
        case "card.otp":
          // Only note that a code arrived; the code itself is read live from GET /codes.
          if (row) await updateCardFields(cardId, { last_otp_at: nowSec });
          break;
        case "topup.completed":
          if (row) {
            await updateCardFields(cardId, {
              last_topup_status: "completed",
              ...(row.first_topup_at == null ? { first_topup_at: nowSec } : {}),
              ...(typeof d.balance_usd === "number" ? { balance_usd: d.balance_usd } : {}),
            });
          }
          break;
        case "topup.failed":
          if (row) await updateCardFields(cardId, { last_topup_status: "failed" });
          break;
        default:
          break;
      }
    }
    await finishEvent(id);
  } catch (e) {
    console.warn("[vibed-webhook] handler error", type, e instanceof Error ? e.name : "error");
    return Response.json({ error: "Try again" }, { status: 500, headers: noStore });
  }
  return ok();
}
