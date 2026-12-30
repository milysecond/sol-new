import { cleanSolanaAddress, parseSolanaAddress } from "./solana-address";
/**
 * Resolve Solana addresses and name-service domains.
 * Supported TLDs: .sol · .bonk · .sns · .skr
 * - .sol  → Bonfida SNS (+ ANS fallback); lookups only while SNS pauses .sol payments
 * - .sns  → AllDomains if live, else Bonfida alias of .sol
 * - .bonk / .skr → AllDomains ANS
 */

export type ResolveKind = "pubkey" | "sol" | "sns" | "ans";

export interface ResolveOk {
  ok: true;
  input: string;
  owner: string;
  kind: ResolveKind;
  domain?: string;
  tld?: string;
  resolvedAs?: string;
}

export interface ResolveErr {
  ok: false;
  input: string;
  error: string;
}

export type ResolveResult = ResolveOk | ResolveErr;

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

// SNS allows underscores in domain and subdomain labels.
const SNS_DOMAIN_RE = /^[a-z0-9_][a-z0-9_-]*(\.[a-z0-9_][a-z0-9_-]*)*\.(sol|sns)$/i;

/** Official supported name TLDs */
export const SUPPORTED_TLDS = ["sol", "bonk", "sns", "skr"] as const;
export type SupportedTld = (typeof SUPPORTED_TLDS)[number];
const SUPPORTED_SET = new Set<string>(SUPPORTED_TLDS);

export const FEATURED_TLDS = SUPPORTED_TLDS;

export const NAME_HINT = "wallet or name.sol / .bonk / .sns / .skr";
export const NAME_PLACEHOLDER = "Address or name.sns / .bonk / .skr";

export function looksLikeDomain(input: string): boolean {
  const s = input.trim().toLowerCase();
  if (!s.includes(".")) return false;
  return DOMAIN_RE.test(s) || SNS_DOMAIN_RE.test(s);
}

export function domainTld(input: string): string | null {
  const s = input.trim().toLowerCase();
  if (!looksLikeDomain(s)) return null;
  return s.split(".").pop() || null;
}

export function supportedDomainTld(input: string): SupportedTld | null {
  const tld = domainTld(input);
  if (!tld || !SUPPORTED_SET.has(tld)) return null;
  return tld as SupportedTld;
}

export function looksLikePubkey(input: string): boolean {
  const s = cleanSolanaAddress(input);
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}

/** Whether a recipient field is trying to enter a name rather than a base58 address. */
export function isDomainRecipient(input: string): boolean {
  const cleaned = cleanSolanaAddress(input);
  return (cleaned.includes(".") || input.trim().endsWith(".")) && !parseSolanaAddress(cleaned);
}

/** SNS has paused sending to .sol during its migration to SRS. */
export function pausedSolPaymentError(input: string): string | null {
  const s = cleanSolanaAddress(input).toLowerCase();
  if (!s.endsWith(".sol")) return null;
  const alt = s.slice(0, -4) + ".sns";
  return "Sending to .sol domains is paused by SNS. Use " + alt + " or the recipient's wallet address.";
}

export async function resolvePaymentRecipient(raw: string): Promise<ResolveResult> {
  const input = cleanSolanaAddress(raw);
  const paused = pausedSolPaymentError(input);
  if (paused) return { ok: false, input, error: paused };
  return resolveRecipient(raw, true);
}

export async function resolveRecipient(raw: string, forPayment = false): Promise<ResolveResult> {
  const input = cleanSolanaAddress(raw);
  if (!input) return { ok: false, input, error: "Enter an address or name" };

  if (looksLikePubkey(input) && !looksLikeDomain(input)) {
    const pk = parseSolanaAddress(input);
    if (pk) return { ok: true, input, owner: pk.toBase58(), kind: "pubkey" };
    return { ok: false, input, error: "Invalid Solana address" };
  }

  if (looksLikeDomain(input)) {
    if (!supportedDomainTld(input)) {
      return {
        ok: false,
        input,
        error: "Supported names: .sol, .bonk, .sns, .skr",
      };
    }
  } else if (!looksLikePubkey(input)) {
    return { ok: false, input, error: `Enter a ${NAME_HINT}` };
  }

  try {
    const res = await fetch("/api/resolve?name=" + encodeURIComponent(input) + (forPayment ? "&purpose=send" : ""));
    const data = (await res.json()) as {
      ok?: boolean;
      owner?: string;
      kind?: ResolveKind;
      domain?: string;
      tld?: string;
      resolvedAs?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.owner) {
      return { ok: false, input, error: data.error || "Name not found" };
    }
    const owner = typeof data.owner === "string" ? parseSolanaAddress(data.owner) : null;
    if (!owner || owner.toBase58() !== data.owner || data.owner === "11111111111111111111111111111111") {
      return { ok: false, input, error: "Name resolved to an invalid address" };
    }
    if (data.domain && data.domain.toLowerCase() !== input.toLowerCase()) {
      return { ok: false, input, error: "Resolved name does not match the recipient" };
    }
    return {
      ok: true,
      input,
      owner: data.owner,
      kind: data.kind || "ans",
      domain: data.domain,
      tld: data.tld,
      resolvedAs: data.resolvedAs,
    };
  } catch {
    return { ok: false, input, error: "Could not resolve name" };
  }
}
