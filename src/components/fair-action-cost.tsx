"use client";

import { useEffect, useState } from "react";
import { formatSolUsd, useSolPrice } from "@/lib/sol-price";
import {
  estimateFairClaimCost,
  estimateFairGraduationCost,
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
  dex = "meteora",
  hasBaseAta = null,
  className = "",
}: {
  kind: "claim" | "settlement" | "graduation";
  dex?: "meteora" | "raydium";
  hasBaseAta?: boolean | null;
  className?: string;
}) {
  const price = useSolPrice();
  const claim = estimateFairClaimCost(hasBaseAta);
  const sol =
    kind === "claim"
      ? claim.sol
      : kind === "graduation"
        ? estimateFairGraduationCost(dex).sol
        : estimateFairSettlementCost().sol;
  const note =
    kind === "claim"
      ? claim.includesAtaRent
        ? hasBaseAta === false
          ? " (incl. new token account rent)"
          : " (if a token account must be created)"
        : " (network fee)"
      : kind === "graduation"
        ? dex === "meteora"
          ? " (Meteora DAMM v2 pool + permanent lock, sponsored by sol.new)"
          : " (Raydium CPMM pool creation fee, paid by you)"
        : " (network fee, paid by you)";
  return (
    <p className={"text-[11px] text-gray-500 dark:text-white/40 font-mono " + className} data-testid={"fair-cost-" + kind}>
      Est. cost: ~{formatSolCost(sol)} ({formatSolUsd(sol, price)}){note}
    </p>
  );
}

