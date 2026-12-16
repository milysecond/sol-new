import { enforceRateLimits, ipRule } from "@/lib/rate-limit";
import { isIdempotencyKey, normalizeEmail, normalizePhone, toCardView } from "@/lib/vibed";
import { scopedIdempotencyKey } from "@/lib/vibed-idem";
import {
  comingSoon,
  getUserCard,
  insertCard,
  jsonNoStore,
  sessionWallet,
  syncCard,
  vibedEnabled,
  vibedErrorResponse,
  vibedFetch,
  type CardRow,
} from "@/lib/vibed-server";

export const dynamic = "force-dynamic";

function local(row: CardRow) {
  return { firstTopupDone: row.first_topup_at != null, lastTopupStatus: row.last_topup_status };
}

/** The signed-in user's card (live from Vibed, cached in Turso). */
export async function GET(req: Request) {
  if (!vibedEnabled()) return comingSoon();
  const wallet = await sessionWallet(req);
  if (!wallet) return jsonNoStore({ error: "Sign in to see your card", code: "NO_SESSION" }, 401);
  const row = await getUserCard(wallet);
  if (!row) return jsonNoStore({ wallet, card: null });
  const live = await vibedFetch("/cards/" + encodeURIComponent(row.card_id));
  if (!live.ok) {
    if (live.code === "PROVIDER_BUSY" || live.status === 503) {
      // Show the last known card instead of an error ("Loading your card details").
      return jsonNoStore({
        wallet,
        card: toCardView(
          { id: row.card_id, status: row.status, last4: row.last4, balance_usd: row.balance_usd, frozen: row.frozen === 1, activation_pending: row.activation_pending === 1, first_topup_min_usd: row.first_topup_min_usd },
          local(row),
        ),
        stale: true,
      });
    }
    return vibedErrorResponse(live);
  }
  await syncCard(row.card_id, live.data).catch(() => {});
  return jsonNoStore({ wallet, card: toCardView({ first_topup_min_usd: row.first_topup_min_usd, ...live.data }, local(row)) });
}

/** "Get your card": POST /cards with client_ref = the user's sol.new wallet address. */
export async function POST(req: Request) {
  if (!vibedEnabled()) return comingSoon();
  const wallet = await sessionWallet(req);
  if (!wallet) return jsonNoStore({ error: "Sign in to get a card", code: "NO_SESSION" }, 401);
  let body: { phone?: unknown; email?: unknown; idempotencyKey?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return jsonNoStore({ error: "Bad request" }, 400);
  }
  if (!isIdempotencyKey(body.idempotencyKey)) return jsonNoStore({ error: "Missing request key. Reload and try again." }, 400);
  const phone = normalizePhone(body.phone);
  if (!phone) return jsonNoStore({ error: "Enter your mobile number in international format, like +61412345678.", code: "BAD_PHONE" }, 400);
  const email = body.email ? normalizeEmail(body.email) : null;
  if (body.email && !email) return jsonNoStore({ error: "That email doesn't look right." }, 400);

  const existing = await getUserCard(wallet);
  if (existing) return jsonNoStore({ error: "You already have a card.", code: "HAS_CARD" }, 409);

  const limited = await enforceRateLimits([ipRule(req.headers, "vibed-card", 3, 86400)], {
    failClosed: true,
    message: "Too many new cards from this network today. Try again tomorrow.",
  });
  if (limited) return limited;

  const r = await vibedFetch<{ card?: Record<string, unknown>; processing?: boolean; id?: string }>("/cards", {
    method: "POST",
    idempotencyKey: await scopedIdempotencyKey("card", wallet, body.idempotencyKey),
    body: {
      type: "standard",
      phone,
      ...(email ? { email } : {}),
      client_ref: wallet,
      name: ("sol.new " + wallet.slice(0, 4) + "…" + wallet.slice(-4)).slice(0, 50),
    },
  });
  if (!r.ok) return vibedErrorResponse(r);
  const card = r.data.card ?? (r.data.id ? (r.data as Record<string, unknown>) : null);
  if (card?.id) await insertCard(wallet, card);
  return jsonNoStore(
    { card: card?.id ? toCardView({ activation_pending: true, ...card }) : null, processing: r.status === 202 || r.data.processing === true },
    r.status === 202 ? 202 : 201,
  );
}
