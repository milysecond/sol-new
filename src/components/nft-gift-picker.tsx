"use client";

import { useEffect, useState } from "react";
import { ImageIcon, RefreshCw } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { NftArtwork, NftBadge } from "@/components/nft-gift-card";
import type { GiftNftItem } from "@/lib/nft-gift";
import type { Network } from "@/lib/network";

export function NftGiftPickerGrid({
  owner,
  network,
  selectedMint,
  onSelect,
}: {
  owner: string | null;
  network: Network;
  selectedMint?: string | null;
  onSelect: (nft: GiftNftItem) => void;
}) {
  const [items, setItems] = useState<GiftNftItem[]>([]);
  const [unsupportedCount, setUnsupportedCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!owner) {
      setItems([]);
      setUnsupportedCount(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(
      `/api/gift/nfts?owner=${encodeURIComponent(owner)}&network=${encodeURIComponent(network)}`,
      { cache: "no-store" },
    )
      .then(async (r) => {
        const j = (await r.json()) as {
          ok?: boolean;
          items?: GiftNftItem[];
          unsupportedCount?: number;
          error?: string;
        };
        if (!r.ok || !j.ok) {
          throw new Error(j.error || "Could not load your NFTs");
        }
        if (!cancelled) {
          setItems(j.items || []);
          setUnsupportedCount(j.unsupportedCount || 0);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not load your NFTs");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [owner, network, nonce]);

  if (loading) {
    return (
      <div className="py-10 text-center space-y-2.5">
        <Spinner size={24} className="mx-auto" />
        <p className="text-xs text-gray-500 dark:text-white/45">
          Loading your NFTs…
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-8 text-center space-y-3">
        <p className="text-xs text-red-500 dark:text-red-400">{error}</p>
        <button
          type="button"
          onClick={() => setNonce((n) => n + 1)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-black/10 dark:border-white/15 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-white/80 hover:border-violet-400/50 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="py-9 px-3 text-center space-y-2">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-500/10 border border-violet-500/20 text-violet-400">
          <ImageIcon className="h-5 w-5" />
        </div>
        <p className="text-sm font-semibold text-gray-900 dark:text-white">
          No giftable NFTs found
        </p>
        <p className="text-xs text-gray-500 dark:text-white/45 max-w-xs mx-auto">
          Supports standard SPL NFTs, Token-2022 NFTs, and Metaplex pNFTs on{" "}
          {network === "devnet" ? "Devnet" : "Mainnet"}.
        </p>
        {unsupportedCount > 0 && (
          <p className="text-[11px] text-violet-600 dark:text-violet-300/75 pt-1">
            {unsupportedCount} Core or compressed{" "}
            {unsupportedCount === 1 ? "NFT" : "NFTs"} detected — Core &amp; cNFT
            gifting is coming soon.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5">
        {items.map((nft) => {
          const active = selectedMint === nft.mint;
          return (
            <button
              key={nft.mint}
              type="button"
              onClick={() => onSelect(nft)}
              className={`group text-left rounded-2xl border p-2 transition cursor-pointer ${
                active
                  ? "border-violet-500 bg-violet-500/15 ring-1 ring-violet-500/40"
                  : "border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] hover:border-violet-400/50 hover:bg-violet-500/[0.06]"
              }`}
            >
              <div className="relative">
                <NftArtwork
                  src={nft.image}
                  alt={nft.name}
                  sizeClass="w-full aspect-square"
                  roundedClass="rounded-xl"
                />
                {nft.kind !== "spl" && (
                  <div className="absolute top-1.5 right-1.5">
                    <NftBadge
                      kind={nft.kind}
                      className="backdrop-blur-md bg-black/70 text-white border-white/20"
                    />
                  </div>
                )}
              </div>
              <div className="mt-2 px-0.5 space-y-0.5">
                <p className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                  {nft.name}
                </p>
                <p className="text-[10px] font-mono text-gray-500 dark:text-white/40 truncate">
                  {nft.collection || `${nft.mint.slice(0, 4)}…${nft.mint.slice(-4)}`}
                </p>
              </div>
            </button>
          );
        })}
      </div>
      {unsupportedCount > 0 && (
        <p className="text-[11px] text-center text-gray-500 dark:text-white/40">
          {unsupportedCount} Core / compressed{" "}
          {unsupportedCount === 1 ? "NFT" : "NFTs"} hidden — Core &amp; cNFT
          gifting coming soon.
        </p>
      )}
    </div>
  );
}
