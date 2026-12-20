"use client";

import { useEffect, useState } from "react";
import { formatSolUsd, useSolPrice } from "@/lib/sol-price";
import {
  estimateFairClaimCost,
  estimateFairSettlementCost,
  formatSolCost,
} from "@/lib/fair-action-costs";

/**
 * Whether `owner` already has an SPL token account for `mint` (ATA or otherwise).
 * Returns null while unknown. Refreshes when `refreshKey` changes.
 */
export function useHasBaseTokenAccount(
  rpc: string,
  owner: string | null | undefined,
  mint: string | null | undefined,
  refreshKey?: unknown,
): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!owner || !mint) {
      setHas(null);
      return;
    }
    (async () => {
      try {
        const { Connection, PublicKey } = await import("@solana/web3.js");
        const conn = new Connection(rpc, "confirmed");
        const res = await conn.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(mint) });
        if (!cancelled) setHas(res.value.length > 0);
      } catch {
        if (!cancelled) setHas(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rpc, owner, mint, refreshKey]);
  return has;
}

export function FairActionCostLine({
  kind,
  hasBaseAta = null,
  className = "",
}: {
  kind: "claim" | "settlement";
  hasBaseAta?: boolean | null;
  className?: string;
}) {
  const price = useSolPrice();
  const claim = estimateFairClaimCost(hasBaseAta);
  const sol = kind === "claim" ? claim.sol : estimateFairSettlementCost().sol;
  const note =
    kind === "claim"
      ? claim.includesAtaRent
        ? hasBaseAta === false
          ? " (incl. new token account rent)"
          : " (if a token account must be created)"
        : " (network fee)"
      : " (network fee, paid by you)";
  return (
    <p className={"text-[11px] text-gray-500 dark:text-white/40 font-mono " + className} data-testid={"fair-cost-" + kind}>
      Est. cost: ~{formatSolCost(sol)} ({formatSolUsd(sol, price)}){note}
    </p>
  );
}

