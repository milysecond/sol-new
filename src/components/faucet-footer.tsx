"use client";

import { useNetwork } from "@/lib/network";
import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";

export function FaucetFooter() {
  const { network } = useNetwork();
  const [faucet, setFaucet] = useState<{ address: string; balance: number | null } | null>(null);

  useEffect(() => {
    if (network !== "devnet") { setFaucet(null); return; }
    fetch("/api/airdrop")
      .then((r) => r.json() as Promise<{ address: string; balance: number | null }>)
      .then(setFaucet)
      .catch(() => {});
  }, [network]);

  if (network !== "devnet" || !faucet) return null;

  return (
    <div className="flex items-center justify-center gap-3 px-6 py-2 bg-zinc-900/[0.02] dark:bg-[#0f0d17] border-t border-zinc-900/10 dark:border-white/[0.08] text-xs text-zinc-500 dark:text-zinc-400">
      <span>🚰 Faucet</span>
      <span className="font-mono">{faucet.address.slice(0, 4)}...{faucet.address.slice(-4)}</span>
      {faucet.balance !== null && (
        <span className="font-mono">{faucet.balance.toFixed(2)} SOL</span>
      )}
      <a
        href={`/address/${faucet.address}`}
        target="_blank"
        className="hover:text-yellow-400 transition"
      >
        <ExternalLink className="w-3 h-3 inline" />
      </a>
    </div>
  );
}
