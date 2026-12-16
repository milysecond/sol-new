import { isIdempotencyKey, toTxns, validateTopupAmount } from "@/lib/vibed";
import { scopedIdempotencyKey } from "@/lib/vibed-idem";
import {
  comingSoon,
  getUserCard,
  jsonNoStore,
  sessionWallet,
  updateCardFields,
  vibedEnabled,
  vibedErrorResponse,
  vibedFetch,
  type CardRow,
} from "@/lib/vibed-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ action: string }> };

/** Ownership: the card always comes from the session wallet's row, never from the request. */
async function ownCard(req: Request): Promise<{ wallet: string; row: CardRow } | Response> {
  if (!vibedEnabled()) return comingSoon();
  const wallet = await sessionWallet(req);
  if (!wallet) return jsonNoStore({ error: "Sign in to use your card", code: "NO_SESSION" }, 401);
  const row = await getUserCard(wallet);
  if (!row) return jsonNoStore({ error: "You don't have a card yet.", code: "NO_CARD" }, 404);
  return { wallet, row };
}

const path = (row: CardRow, rest = "") => "/cards/" + encodeURIComponent(row.card_id) + rest;

export async function GET(req: Request, { params }: Ctx) {
  const { action } = await params;
  const own = await ownCard(req);
  if (own instanceof Response) return own;
  if (action === "transactions") {
    const r = await vibedFetch(path(own.row, "/transactions"));
    if (!r.ok) return vibedErrorResponse(r);
    const d = r.data as { stale?: boolean; as_of?: string | null };
    return jsonNoStore({ transactions: toTxns(r.data), stale: d.stale === true, asOf: d.as_of ?? null });
  }
  if (action === "codes") {
    const r = await vibedFetch<{ codes?: { code?: string; kind?: string; received_at?: string }[] }>(path(own.row, "/codes"));
    if (!r.ok) return vibedErrorResponse(r);
    const codes = (r.data.codes ?? []).slice(0, 20).map((c) => ({
      code: String(c.code ?? ""),
      kind: String(c.kind ?? "code"),
      receivedAt: c.received_at ?? null,
    }));
    return jsonNoStore({ codes });
  }
  return jsonNoStore({ error: "Not found" }, 404);
}

export async function POST(req: Request, { params }: Ctx) {
  const { action } = await params;
  const own = await ownCard(req);
  if (own instanceof Response) return own;
  const { wallet, row } = own;
  let body: { amount?: unknown; idempotencyKey?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  if (action === "reveal") {
    // Full number + CVV: only to the owner, no-store, never logged or stored.
    const r = await vibedFetch<{ number?: string; cvv?: string; expiry?: string; last4?: string }>(path(row, "?reveal=true"));
    if (!r.ok) return vibedErrorResponse(r);
    return jsonNoStore({
      number: typeof r.data.number === "string" ? r.data.number : null,
      cvv: typeof r.data.cvv === "string" ? r.data.cvv : null,
      expiry: typeof r.data.expiry === "string" ? r.data.expiry : null,
    });
  }

  if (!isIdempotencyKey(body.idempotencyKey)) return jsonNoStore({ error: "Missing request key. Reload and try again." }, 400);
  const idem = await scopedIdempotencyKey(action, wallet, body.idempotencyKey);

  if (action === "topup") {
    const check = validateTopupAmount(body.amount, {
      firstTopupDone: row.first_topup_at != null,
      firstTopupMinUsd: row.first_topup_min_usd,
    });
    if (!check.ok) return jsonNoStore({ error: check.error, code: "BAD_AMOUNT" }, 400);
    const r = await vibedFetch<{ status?: string; message?: string; amount_usd?: number }>(path(row, "/topup"), {
      method: "POST",
      idempotencyKey: idem,
      body: { amount: check.amount },
    });
    if (!r.ok) return vibedErrorResponse(r);
    const status = r.data.status ?? (r.status === 202 ? "processing" : "completed");
    await updateCardFields(row.card_id, {
      last_topup_status: status,
      ...(row.first_topup_at == null ? { first_topup_at: Math.floor(Date.now() / 1000) } : {}),
    }).catch(() => {});
    return jsonNoStore({ status, amountUsd: r.data.amount_usd ?? check.amount, message: r.data.message ?? null }, r.status);
  }

  if (action === "freeze" || action === "unfreeze") {
    const r = await vibedFetch<{ status?: string }>(path(row, "/" + action), { method: "POST", idempotencyKey: idem, body: {} });
    if (!r.ok) return vibedErrorResponse(r);
    await updateCardFields(row.card_id, { frozen: action === "freeze" ? 1 : 0 }).catch(() => {});
    return jsonNoStore({ frozen: action === "freeze" });
  }

  if (action === "wallet-code") {
    // Personal, short-lived link: returned once, never stored or logged.
    const r = await vibedFetch<{ status?: string; wallet_link?: string }>(path(row, "/wallet-code"), {
      method: "POST",
      idempotencyKey: idem,
      body: {},
    });
    if (!r.ok) return vibedErrorResponse(r);
    const link = r.data.wallet_link;
    if (typeof link !== "string" || !/^https:\/\//.test(link)) return jsonNoStore({ error: "No wallet link came back. Try again." }, 502);
    return jsonNoStore({ walletLink: link });
  }

  return jsonNoStore({ error: "Not found" }, 404);
}
