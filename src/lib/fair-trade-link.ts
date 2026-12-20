/**
 * "Trade" links for Fair / Genesis launch pools.
 *
 * sol.new's token pages send traders to Jupiter (e.g. /token/[mint] "Buy on Jup",
 * /curve "Trade on Jupiter") using https://jup.ag/tokens/<mint>?refId=yfgv2ibxy07v.
 * Fair pools graduate to a Raydium pool quoted in SOL or USDC, so we open the Jupiter
 * swap page pre-set to that quote currency -> token pair.
 */

export const FAIR_JUP_REF_ID = "yfgv2ibxy07v";

export type FairTradeQuote = "SOL" | "USDC";
export type FairTradeNetwork = "mainnet" | "devnet";

export interface FairTradeLink {
  href: string;
  /** Short label, e.g. "Trade on Jupiter". */
  label: string;
  external: boolean;
  /** True when the pool has graduated to Raydium (liquidity is live). */
  graduated: boolean;
}

/** True once graduation has created the DEX LP (Meteora DAMM v2 or legacy Raydium CPMM). */
export function fairPoolTradable(s: {
  graduated?: boolean | null;
  meteoraGraduated?: boolean | null;
  raydiumGraduated?: boolean | null;
  phase?: string | null;
}): boolean {
  return Boolean(s.graduated || s.meteoraGraduated || s.raydiumGraduated);
}

export function fairTradeLink(opts: {
  mint: string;
  quoteSymbol?: FairTradeQuote | string | null;
  network?: FairTradeNetwork | string | null;
  graduated?: boolean;
}): FairTradeLink {
  const mint = encodeURIComponent(opts.mint);
  const quote: FairTradeQuote = opts.quoteSymbol === "USDC" ? "USDC" : "SOL";
  const graduated = Boolean(opts.graduated);
  if (opts.network === "devnet") {
    // Jupiter only trades mainnet tokens; Raydium's swap UI supports devnet via cluster.
    const input =
      quote === "USDC" ? "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU" : "sol";
    return {
      href:
        "https://raydium.io/swap/?inputMint=" +
        input +
        "&outputMint=" +
        mint +
        "&cluster=devnet",
      label: "Trade on Raydium",
      external: true,
      graduated,
    };
  }
  return {
    href:
      "https://jup.ag/swap/" + quote + "-" + mint + "?refId=" + FAIR_JUP_REF_ID,
    label: "Trade on Jupiter",
    external: true,
    graduated,
  };
}
