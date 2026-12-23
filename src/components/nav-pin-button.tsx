"use client";

import { Pin } from "lucide-react";
import { MAX_PINNED_NAV_ITEMS, isPinnableNavHref, usePinnedNav } from "@/lib/nav-pins";

/**
 * Small pin / unpin toggle shown next to a tool in any "More" menu.
 * Never navigates (stops the click from reaching a parent link/row).
 * Renders nothing for items that cannot be pinned (e.g. primary rail items).
 */
export function NavPinButton({
  href,
  label,
  className = "",
  size = 16,
}: {
  href: string;
  label: string;
  className?: string;
  size?: number;
}) {
  const { isPinned, togglePin, limitReached } = usePinnedNav();
  if (!isPinnableNavHref(href)) return null;
  const pinned = isPinned(href);
  const blocked = !pinned && limitReached;
  const title = pinned
    ? "Unpin " + label
    : blocked
      ? "Pin limit reached (" + MAX_PINNED_NAV_ITEMS + "). Unpin one first."
      : "Pin " + label;
  return (
    <button
      type="button"
      data-testid="nav-pin-toggle"
      data-pinned={pinned ? "true" : "false"}
      aria-pressed={pinned}
      aria-label={pinned ? "Unpin " + label : "Pin " + label}
      title={title}
      disabled={blocked}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!blocked) togglePin(href);
      }}
      className={
        "shrink-0 inline-flex items-center justify-center rounded-full transition touch-manipulation cursor-pointer disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60 " +
        (pinned
          ? "text-purple-600 dark:text-purple-300 bg-purple-500/15 hover:bg-purple-500/25 "
          : "text-gray-400 dark:text-white/35 hover:text-purple-600 dark:hover:text-purple-300 hover:bg-black/5 dark:hover:bg-white/10 ") +
        className
      }
    >
      <Pin
        size={size}
        strokeWidth={pinned ? 2.5 : 2}
        className={pinned ? "fill-current" : ""}
        aria-hidden="true"
      />
    </button>
  );
}
