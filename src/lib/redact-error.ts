/**
 * Audit H-2: make sure RPC URLs / API keys can never reach an API response.
 * Pure (no imports) so it is safe anywhere and trivially testable.
 */

const MAX_LEN = 240;

/** Strip URLs, key-like query params, and provider hostnames from a string. */
export function sanitizeErrorMessage(msg: string): string {
  let out = String(msg ?? "");
  // Full URLs (any scheme://...), including ws(s) and anything with a query.
  out = out.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]}]+/gi, "[redacted-url]");
  // key=value pairs left over (e.g. "?api-key=abc" split off from a URL).
  out = out.replace(
    /\b(api[-_]?key|apikey|key|token|access[-_]?token|auth|authorization|secret|password|sig)=[^\s&"'<>)\]}]+/gi,
    "$1=[redacted]",
  );
  // Bare provider / RPC hostnames (with or without path), e.g. "x.helius-rpc.com".
  out = out.replace(
    /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:helius-rpc\.com|helius\.xyz|publicnode\.com|aex402\.com|fluxrpc\.com|quiknode\.pro|alchemy\.com|rpcpool\.com|triton\.one)\b[^\s"'<>)\]}]*/gi,
    "[redacted-host]",
  );
  // Bearer tokens.
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
  out = out.replace(/\s+/g, " ").trim();
  if (out.length > MAX_LEN) out = `${out.slice(0, MAX_LEN)}…`;
  return out;
}

/**
 * Client-safe error text for any thrown value (including @solana/web3.js
 * Connection fetch errors, which embed the endpoint URL). Keeps useful text
 * like "Blockhash not found" / "Simulation failed" and drops URLs and keys.
 */
export function redactRpcError(err: unknown, fallback = "Request failed"): string {
  let raw: string;
  if (err instanceof Error) raw = err.message;
  else if (typeof err === "string") raw = err;
  else {
    try {
      raw = JSON.stringify(err) ?? "";
    } catch {
      raw = "";
    }
  }
  const clean = sanitizeErrorMessage(raw);
  // Nothing left but redaction markers → not useful to a client.
  if (!clean || /^(\[redacted-[a-z]+\]\s*)+$/.test(clean)) return fallback;
  return clean;
}
