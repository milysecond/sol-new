/**
 * Default token socials: when a launcher leaves website / X / Telegram empty,
 * the token's metadata points to sol.new's own links instead.
 * A field holding only its bare prefix (e.g. "https://x.com/") counts as empty.
 */
export const SOLNEW_DEFAULT_SOCIALS = {
  website: "https://sol.new",
  twitter: "https://x.com/soldotnew",
  telegram: "https://t.me/soldotnew",
} as const;

const BARE = new Set([
  "",
  "@",
  "http://",
  "https://",
  "x.com",
  "twitter.com",
  "https://x.com",
  "https://x.com/",
  "https://twitter.com",
  "https://twitter.com/",
  "t.me",
  "https://t.me",
  "https://t.me/",
]);

export function isEmptySocial(v: string | null | undefined): boolean {
  return BARE.has(String(v ?? "").trim().toLowerCase());
}

export function withDefaultSocials<T extends { website?: string; twitter?: string; telegram?: string }>(
  s: T,
): T & { website: string; twitter: string; telegram: string } {
  return {
    ...s,
    website: isEmptySocial(s.website) ? SOLNEW_DEFAULT_SOCIALS.website : String(s.website).trim(),
    twitter: isEmptySocial(s.twitter) ? SOLNEW_DEFAULT_SOCIALS.twitter : String(s.twitter).trim(),
    telegram: isEmptySocial(s.telegram) ? SOLNEW_DEFAULT_SOCIALS.telegram : String(s.telegram).trim(),
  };
}
