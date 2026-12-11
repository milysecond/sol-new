/** Shared outbound links for a token mint (create + manage screens). */

/** sol.new's Jupiter referral (same format as /token/[mint] and the Telegram log). */
export function jupiterBuyUrl(mint: string): string {
  return `https://jup.ag/tokens/${mint}?refId=yfgv2ibxy07v`;
}

/** Pre-fills sol.new's send flow with this token selected. */
export function sendTokenHref(mint: string): string {
  return `/wallet/send?mint=${encodeURIComponent(mint)}`;
}
