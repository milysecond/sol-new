/**
 * SSRF-hardened fetch for untrusted (on-chain / user-supplied) URLs — audit M-5.
 *
 * - https: only, default port only, no credentials in the URL
 * - rejects localhost / *.local / *.internal / metadata hostnames and any
 *   private, loopback, link-local, CGNAT, multicast or reserved IP literal
 *   (IPv4, IPv6, IPv4-mapped IPv6, and decimal/octal/hex IPv4 shorthands)
 * - redirects are followed manually (max 3) and every hop is re-validated
 * - hard timeout + streamed byte cap BEFORE JSON.parse
 *
 * Pure apart from `fetch`; unit tested in mediums.test.ts.
 */
import { expandIpv6, parseIpv4 } from "@/lib/client-ip";

export const SAFE_FETCH_DEFAULT_MAX_BYTES = 64 * 1024;
const MAX_REDIRECTS = 3;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa", ".lan", ".corp", ".intranet"];

function privateIpv4(o: number[]): boolean {
  const [a, b] = [o[0]!, o[1]!];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (o[2] === 0 || o[2] === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && o[2] === 100) ||
    (a === 203 && b === 0 && o[2] === 113) ||
    a >= 224 // multicast + reserved + broadcast
  );
}

function privateIpv6(h: number[]): boolean {
  if (h.every((x) => x === 0)) return true; // ::
  if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return true; // ::1
  // IPv4-mapped / -compatible / NAT64 well-known prefix → check the IPv4 part
  const v4 = [h[6]! >> 8, h[6]! & 0xff, h[7]! >> 8, h[7]! & 0xff];
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) return privateIpv4(v4);
  if (h[0] === 0x64 && h[1] === 0xff9b) return privateIpv4(v4);
  const first = h[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (first === 0x2001 && h[1] === 0x0db8) return true; // documentation
  return false;
}

/** Numeric IPv4 shorthands browsers/URL parsers may accept (e.g. 2130706433, 0x7f.1). */
function looksNumericHost(host: string): boolean {
  return /^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+)){0,3}$/i.test(host);
}

/** Why a URL is unsafe to fetch server-side, or null when it's OK. */
export function unsafeUrlReason(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "invalid url";
  }
  if (u.protocol !== "https:") return "https only";
  if (u.username || u.password) return "credentials in url";
  if (u.port && u.port !== "443") return "non-default port";
  let host = u.hostname.toLowerCase();
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return "no host";
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return "internal hostname";
  if (host.startsWith("[") || host.includes(":")) {
    const h = expandIpv6(host);
    if (!h) return "bad ipv6";
    return privateIpv6(h) ? "private address" : "ip literal";
  }
  const v4 = parseIpv4(host);
  if (v4) return privateIpv4(v4) ? "private address" : "ip literal";
  if (looksNumericHost(host)) return "ip literal";
  if (!host.includes(".")) return "single-label hostname";
  return null;
}

export function isSafeFetchUrl(raw: string): boolean {
  return unsafeUrlReason(raw) === null;
}

/** Read at most `maxBytes` from a body stream; null if it is larger. */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const len = Number(res.headers.get("content-length") || 0);
  if (len > maxBytes) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export type SafeFetchOptions = {
  maxBytes?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

/**
 * GET an untrusted URL with SSRF guards (https-only public hosts, manual
 * redirects re-checked each hop, size cap, timeout). Returns body bytes +
 * content type, or null on any violation. Never throws.
 */
export async function safeFetchBytes(
  url: string,
  opts: SafeFetchOptions & { accept?: string } = {},
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const maxBytes = opts.maxBytes ?? SAFE_FETCH_DEFAULT_MAX_BYTES;
  const doFetch = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 5000);
  try {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isSafeFetchUrl(current)) return null;
      const res = await doFetch(current, {
        signal: ctrl.signal,
        redirect: "manual",
        headers: { Accept: opts.accept ?? "*/*" },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!loc) return null;
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const bytes = await readCapped(res, maxBytes);
      if (!bytes) return null;
      const contentType = (res.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
      return { bytes, contentType };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET an untrusted URL and parse JSON. Returns null on any policy violation,
 * network error, non-2xx, oversize body, or invalid JSON. Never throws.
 */
export async function safeFetchJson<T = unknown>(url: string, opts: SafeFetchOptions = {}): Promise<T | null> {
  const got = await safeFetchBytes(url, { ...opts, accept: "application/json" });
  if (!got) return null;
  try {
    return JSON.parse(new TextDecoder().decode(got.bytes)) as T;
  } catch {
    return null;
  }
}
