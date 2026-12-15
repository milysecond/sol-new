"use client";

import { formatSolUsd, useSolPrice } from "@/lib/sol-price";

/**
 * Wallet SOL balance with its USD value, always together: "1.2340 SOL · $245.10".
 * While the price loads (or is unavailable) the USD side shows a muted "$—"; SOL is never hidden.
 * Pass `solText` to keep a call site's existing SOL formatting.
 */
export function SolBalance({
  sol,
  solText,
  digits = 4,
  hide = false,
  className,
  usdClassName,
}: {
  sol: number | null | undefined;
  /** Pre-formatted SOL text (e.g. "1.23 SOL"); defaults to sol.toFixed(digits) + " SOL". */
  solText?: string;
  digits?: number;
  hide?: boolean;
  className?: string;
  usdClassName?: string;
}) {
  const price = useSolPrice();
  const left =
    solText ??
    (hide
      ? "•••• SOL"
      : sol == null || !Number.isFinite(sol)
        ? "— SOL"
        : `${sol.toFixed(digits)} SOL`);
  const usd = formatSolUsd(sol, price, hide);
  return (
    <span className={className} data-sol-usd-balance="">
      {left}
      <span className="opacity-50"> · </span>
      <span
        className={`${usd === "$—" ? "opacity-40" : "opacity-75"} ${usdClassName ?? ""}`.trim()}
        data-sol-usd=""
      >
        {usd}
      </span>
    </span>
  );
}

/** Just the USD side of a SOL balance (for places that already render the SOL amount). */
export function SolUsd({
  sol,
  hide = false,
  prefix = true,
  className,
}: {
  sol: number | null | undefined;
  hide?: boolean;
  /** Show the " · " separator before the USD value. */
  prefix?: boolean;
  className?: string;
}) {
  const price = useSolPrice();
  const usd = formatSolUsd(sol, price, hide);
  return (
    <span className={className} data-sol-usd="">
      {prefix && <span className="opacity-50"> · </span>}
      <span className={usd === "$—" ? "opacity-40" : "opacity-75"}>{usd}</span>
    </span>
  );
}
