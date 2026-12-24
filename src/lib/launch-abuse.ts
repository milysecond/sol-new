/**
 * Launch-abuse guard shared by Curve (/api/curve/*) and Flat (/api/create/*).
 *
 * - Regions in SELF_FUNDED_ONLY_COUNTRIES (default: Indonesia "ID") never get
 *   sol.new-sponsored (free) launches. They can still launch self-funded, where
 *   the creator pays the ~0.016 SOL network rent from their own wallet and
 *   devWk spends 0 lamports.
 * - BANNED_LAUNCH_WALLETS are blocked from launching entirely (HTTP 403).
 *
 * Client-safe: constants + pure helpers only.
 */

/** ISO 3166-1 alpha-2 countries where free sponsored launches are disabled. */
export const SELF_FUNDED_ONLY_COUNTRIES: ReadonlySet<string> = new Set(["ID"]);

/**
 * Countries that are self-funded only, including any extras from the optional
 * comma/space-separated env var SELF_FUNDED_ONLY_COUNTRIES (e.g. "ID,XX").
 * The default "ID" is always included.
 */
export function selfFundedOnlyCountries(envValue: string | undefined = process.env.SELF_FUNDED_ONLY_COUNTRIES): Set<string> {
  const out = new Set<string>(SELF_FUNDED_ONLY_COUNTRIES);
  if (typeof envValue === "string") {
    for (const part of envValue.split(/[\s,]+/)) {
      const cc = part.trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(cc)) out.add(cc);
    }
  }
  return out;
}

/** Cloudflare sets cf-ipcountry on every request that reaches the Worker. */
export function getRequestCountry(request: Request): string | null {
  const raw = request.headers.get("cf-ipcountry")?.trim().toUpperCase();
  return raw ? raw : null;
}

/** True when the request comes from a region where free sponsored launches are disabled. */
export function isCountrySelfFundedOnly(request: Request, envValue?: string): boolean {
  const cc = getRequestCountry(request);
  if (!cc) return false;
  return selfFundedOnlyCountries(envValue).has(cc);
}

export const BANNED_WALLET_ERROR = "This wallet is restricted from launching tokens on sol.new.";

export const REGION_SELF_FUNDED_ERROR =
  "Free sponsored launches are not available in your region. Self-funded launch (~0.016 SOL) is still available.";

/** Known free-launch spam ring (linked throwaway wallets). */
export const BANNED_LAUNCH_WALLETS: ReadonlySet<string> = new Set([
  "3hcFKXa2WaBASrEs47JDjqiZNpxGuEFRCK6LQbssTpCQ",
  "6NsexEgb7CQsUDfUv1NVyohN2znCsPU3VdAPoAJJ2vMu",
  "FJWbcKkyRbvRxasosXHdjpNePhPyVcj7JerDjzRG7gjN",
  "CLTSAbCmxMtsaW4HyFVKLaLYy5Rr83NNnbUdSF7Yu1Xq",
  "F4RQKM8fioHj9PKo8Yz33f44iteS7suS7tv34A7vtbEh",
  "Cx6Dwnx9saMn4Xj6Xv4Wxu2HFv6WHs3nHUGi6WmSBpWR",
  "Atj2bfMqqFfjie3H66cBGi4cVxeMtpaeQJvJ2C444CQW",
  "8DDM7mmLo9yEpHA6c9kQaRrfUgWRcri18CYBoC9MQjKL",
  "7smH3dNZ51ntPcZJkNn9Z7mUBwXkkCRgpvgvRvoJBnF4",
  "2NAEVKoETvX8CQdWP5S3KVnamXKGL8BMDuHp2SwHkxqV",
  "fns2VpvcMsQRspGR2dyztQa8sx7uuPBeP57GeHjBmc1",
  "DYXtywPoDi5aU91GGbAhiEEuH7FPDfvKnrFKDRwdwzbB",
  "BtmHb95owM343znHCDUBrHCGqYHGFc7JMX7xrKLG3Ncu",
  "BqssUtYk9jZFmbKyoi2sL3DvtVx4bHVQC9qJ7g1tmaRx",
  "BjT8aBwxPpzRveQKCfxTfmXCZs9ftyNZ822EU5kY5jz9",
  "3Lponf635JBWEJhbva8GWUAauHcX1SXXztj6JjbzrrSr",
  "38UBEpyLek49dG3D5PMihK2AzEtkQpNr3pM9bnoZYnjt",
]);

export function isWalletBannedFromLaunch(wallet: string | null | undefined): boolean {
  if (typeof wallet !== "string") return false;
  const w = wallet.trim();
  return w.length > 0 && BANNED_LAUNCH_WALLETS.has(w);
}

/** True when any of the given wallet identifiers (creator / wallet / payer) is banned. */
export function anyWalletBannedFromLaunch(...wallets: unknown[]): boolean {
  return wallets.some((w) => typeof w === "string" && isWalletBannedFromLaunch(w));
}
