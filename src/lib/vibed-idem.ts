/**
 * Upstream Idempotency-Key: SHA-256 of (action, wallet, client key), so one
 * user's key can never replay another user's request, and a retry of the same
 * submit (same client key) maps to the same upstream key.
 */
export async function scopedIdempotencyKey(action: string, wallet: string, clientKey: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("sol.new:" + action + ":" + wallet + ":" + clientKey));
  return "solnew-" + action + "-" + Array.from(new Uint8Array(d).slice(0, 20), (b) => b.toString(16).padStart(2, "0")).join("");
}
