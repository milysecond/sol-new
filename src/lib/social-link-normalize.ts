/**
 * Normalizes X and Telegram links entered on sol.new forms.
 * Handles ("@name" or "name") become https://x.com/name or https://t.me/name.
 * Full URLs on twitter.com, x.com, t.me or telegram.me (with or without scheme/www)
 * become the canonical https://x.com/... or https://t.me/... form, without a leading
 * "@", trailing slashes, query strings or fragments. Anything else is returned trimmed.
 */

export type NormalizableSocial = "twitter" | "telegram";

const HOSTS: Record<NormalizableSocial, { hosts: string[]; canonical: string }> = {
  twitter: { hosts: ["x.com", "twitter.com", "mobile.twitter.com", "mobile.x.com"], canonical: "https://x.com" },
  telegram: { hosts: ["t.me", "telegram.me", "telegram.dog"], canonical: "https://t.me" },
};

const HANDLE = /^@?[A-Za-z0-9_]{1,64}$/;

export function normalizeSocialLink(kind: NormalizableSocial, raw: string): string {
  const input = (raw ?? "").trim();
  if (!input || /^@+$/.test(input)) return "";
  const { hosts, canonical } = HOSTS[kind];

  // Bare handle.
  if (HANDLE.test(input)) {
    const h = input.replace(/^@+/, "");
    return h ? `${canonical}/${h}` : "";
  }

  // URL, with or without a scheme.
  const m = input.match(/^(?:https?:\/\/)?(?:www\.)?([^\/?#\s]+)(?:[\/?#](.*))?$/i);
  if (!m) return input;
  const host = m[1].toLowerCase();
  if (!hosts.includes(host)) return input;

  let rest = m[2] ?? "";
  rest = rest.split(/[?#]/)[0];
  const segments = rest
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return input; // just the domain, no handle
  segments[0] = segments[0].replace(/^@+/, "");
  // Drop trailing slashes (already removed by filter) and rejoin.
  return `${canonical}/${segments.join("/")}`;
}
