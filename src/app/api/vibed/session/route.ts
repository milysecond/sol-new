import { consumeOnce } from "@/lib/db";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";
import { signCardSession, VIBED_SESSION_COOKIE } from "@/lib/vibed";
import { comingSoon, jsonNoStore, sessionCookie, vibedApiKey, vibedEnabled } from "@/lib/vibed-server";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Start a card session: one wallet signature over
 *   sol.new:auth:v1:vibed-session:self:<wallet>:<ts>
 * then an HttpOnly cookie (path /api/vibed, 12 h) so polling needs no prompts.
 */
export async function POST(req: Request) {
  if (!vibedEnabled()) return comingSoon();
  const limited = await enforceRateLimits([ipRule(req.headers, "vibed-session", 30, 3600)]);
  if (limited) return limited;
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const res = verifyWalletAuth({ action: "vibed-session", resource: "self", proof: walletAuthFromRequest(req.headers, body) });
  if (!res.ok) return jsonNoStore({ error: res.error }, res.status);
  const proof = walletAuthFromRequest(req.headers, body)!;
  const fresh = await consumeOnce("vibed-session", String(proof.signature), Math.floor(Date.now() / 1000) + 600);
  if (!fresh) return jsonNoStore({ error: "Signature already used. Try again." }, 401);
  const token = await signCardSession(res.wallet, vibedApiKey()!);
  return jsonNoStore({ wallet: res.wallet }, 200, { "Set-Cookie": sessionCookie(token) });
}

export async function DELETE() {
  return jsonNoStore({ ok: true }, 200, {
    "Set-Cookie": VIBED_SESSION_COOKIE + "=; Path=/api/vibed; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
  });
}
