/**
 * Client IP → rate-limit key. Pure (no DB) so it can be unit-tested.
 *
 * Only `cf-connecting-ip` is trusted: Cloudflare sets (and overwrites) it on
 * every request to the Worker. `x-forwarded-for` / `x-real-ip` are
 * client-controlled and must never feed a limit.
 *
 * IPv6 clients usually get a whole /64 (2^64 addresses), so per-address
 * limits are trivially bypassed by rotating host bits. IPv6 keys are
 * collapsed to their /64 prefix (audit M-9).
 */

/** Expand an IPv6 literal to 8 hextets, or null if it isn't valid IPv6. */
function expandIpv6(raw: string): number[] | null {
  let s = raw.trim().toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(":")) return null;

  // Embedded IPv4 tail (e.g. ::ffff:1.2.3.4) → two hextets.
  const lastColon = s.lastIndexOf(":");
  const tail = s.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    s = `${s.slice(0, lastColon + 1)}${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`;
  }

  const dbl = s.split("::");
  if (dbl.length > 2) return null;
  const head = dbl[0] ? dbl[0].split(":") : [];
  const rest = dbl.length === 2 && dbl[1] ? dbl[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (dbl.length === 1 && missing !== 0) return null;
  if (dbl.length === 2 && missing < 1) return null;
  const parts = [...head, ...Array(dbl.length === 2 ? missing : 0).fill("0"), ...rest];
  if (parts.length !== 8) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    out.push(parseInt(p, 16));
  }
  return out;
}

export function parseIpv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s.trim());
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n >= 0 && n <= 255) ? o : null;
}

export { expandIpv6 };

/**
 * Normalize an IP for use as a rate-limit key:
 * - IPv4 → as-is
 * - IPv4-mapped IPv6 (::ffff:a.b.c.d) → the IPv4 address
 * - other IPv6 → its /64 prefix, e.g. "2001:db8:1:2::/64"
 */
export function normalizeIpForRateLimit(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (parseIpv4(s)) return s;
  const h = expandIpv6(s);
  if (!h) return s;
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
    return `${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`;
  }
  return `${h.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}

export function clientIpFrom(headers: Headers): string {
  const raw = headers.get("cf-connecting-ip")?.trim();
  return raw ? normalizeIpForRateLimit(raw) : "no-cf-ip";
}
