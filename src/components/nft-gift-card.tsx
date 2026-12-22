"use client";

import { useState } from "react";
import { ImageIcon, Sparkles, Lock } from "lucide-react";
import {
  nftKindBadgeLabel,
  sanitizeNftImageUrl,
  type GiftNftItem,
  type GiftNftKind,
} from "@/lib/nft-gift";

function shortMint(mint: string): string {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

export function NftBadge({
  kind,
  className = "",
}: {
  kind: GiftNftKind;
  className?: string;
}) {
  const label = nftKindBadgeLabel(kind);
  const style =
    kind === "core"
      ? "bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-400/40"
      : kind === "cnft"
        ? "bg-purple-500/20 text-purple-700 dark:text-purple-200 border-purple-400/40"
        : kind === "pnft"
          ? "bg-violet-500/20 text-violet-700 dark:text-violet-300 border-violet-500/35"
          : kind === "token-2022"
            ? "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/30"
            : "bg-black/5 dark:bg-white/10 text-gray-700 dark:text-white/75 border-black/10 dark:border-white/15";

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${style} ${className}`}
    >
      {(kind === "pnft" || kind === "core") && <Sparkles className="h-2.5 w-2.5" />}
      {label}
    </span>
  );
}

export function NftArtwork({
  src,
  alt,
  sizeClass = "w-full aspect-square",
  roundedClass = "rounded-xl",
}: {
  src: string | null | undefined;
  alt: string;
  sizeClass?: string;
  roundedClass?: string;
}) {
  const safe = sanitizeNftImageUrl(src);
  const [failed, setFailed] = useState(false);

  if (!safe || failed) {
    return (
      <div
        className={`${sizeClass} ${roundedClass} flex items-center justify-center bg-gradient-to-br from-violet-950/90 via-[#120e1c] to-[#09080f] border border-violet-500/25 text-violet-300/70`}
        aria-label={alt}
      >
        <ImageIcon className="h-1/3 w-1/3 max-h-10 max-w-10" />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} ${roundedClass} overflow-hidden bg-[#0c0a14] border border-black/10 dark:border-white/10`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={safe}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    </div>
  );
}

export function SelectedNftGiftCard({
  nft,
  onChangeClick,
  disabled,
}: {
  nft: GiftNftItem;
  onChangeClick: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-violet-500/30 bg-violet-500/[0.06] dark:bg-[#110e1b] p-3.5 flex items-center gap-3.5 shadow-[0_0_24px_rgba(139,92,246,0.08)]">
      <NftArtwork
        src={nft.image}
        alt={nft.name}
        sizeClass="w-16 h-16 shrink-0"
        roundedClass="rounded-xl"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <p className="font-semibold text-sm text-gray-900 dark:text-white truncate">
            {nft.name}
          </p>
          <NftBadge kind={nft.kind} />
        </div>
        <p className="text-[11px] font-mono text-gray-500 dark:text-white/45 truncate">
          {nft.collection ? `${nft.collection} · ` : ""}
          {shortMint(nft.mint)}
        </p>
        <div className="inline-flex items-center gap-1 text-[11px] text-violet-600 dark:text-violet-300/90 font-medium">
          <Lock className="h-3 w-3" />
          Quantity locked to 1 NFT
        </div>
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={onChangeClick}
        className="shrink-0 rounded-xl border border-black/10 dark:border-white/15 bg-black/5 dark:bg-white/5 hover:border-violet-400/50 px-3 py-1.5 text-xs font-semibold text-gray-700 dark:text-white/80 transition cursor-pointer disabled:opacity-50"
      >
        Change
      </button>
    </div>
  );
}

export function ClaimNftPreviewCard({
  nft,
  eyebrow,
  subtitle,
}: {
  nft: {
    mint: string;
    name: string;
    image?: string | null;
    collection?: string | null;
    kind: GiftNftKind;
  };
  eyebrow?: string;
  subtitle?: string;
}) {
  return (
    <div className="relative mx-auto w-full max-w-[300px] rounded-3xl border border-violet-500/30 bg-white dark:bg-[#0d0b14] p-3.5 shadow-[0_12px_48px_rgba(124,58,237,0.18)] space-y-3">
      <div className="pointer-events-none absolute -inset-3 -z-10 rounded-[28px] bg-violet-500/15 blur-2xl" />
      <div className="relative">
        <NftArtwork
          src={nft.image}
          alt={nft.name}
          sizeClass="w-full aspect-square"
          roundedClass="rounded-2xl"
        />
        <div className="absolute top-2.5 right-2.5">
          <NftBadge
            kind={nft.kind}
            className="backdrop-blur-md bg-black/65 dark:bg-black/75 text-white border-white/20"
          />
        </div>
      </div>
      <div className="px-1 space-y-1 text-left">
        {eyebrow && (
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-violet-600 dark:text-violet-300/80">
            {eyebrow}
          </p>
        )}
        <h2 className="text-lg font-bold tracking-tight text-gray-900 dark:text-white leading-snug break-words">
          {nft.name}
        </h2>
        <div className="flex items-center justify-between gap-2 text-xs text-gray-500 dark:text-white/45">
          <span className="truncate">{subtitle || nft.collection || "Solana NFT"}</span>
          <span className="font-mono shrink-0 text-[11px]">{shortMint(nft.mint)}</span>
        </div>
      </div>
    </div>
  );
}
