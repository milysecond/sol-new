"use client";

import { useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { isHolidaySeason } from "@/lib/holiday-season";

const PILL_KEY = "solnew:holiday-pill-dismissed";

// Tiny external store for the user's holiday preferences (localStorage-backed).
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribePrefs = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
// Re-check the season hourly so everything turns off by itself after 3 Jan 2027.
const subscribeSeason = (l: () => void) => {
  const id = window.setInterval(l, 60 * 60 * 1000);
  return () => window.clearInterval(id);
};
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage blocked */
  }
  emit();
};
const readPillVisible = () => read(PILL_KEY) !== "1";

/**
 * Seasonal "Happy Holidays" touch: a small dismissible greeting strip.
 * The falling-snow effect was removed on 26 Dec 2026 at Sal's request.
 * Only renders inside the holiday window (see src/lib/holiday-season.ts) and
 * disappears automatically after 3 Jan 2027 AEDT. The greeting is a slim
 * in-flow strip at the very top of the page so it never covers the mobile
 * bottom nav, prompts or CTA buttons.
 * Server snapshot is inactive, so there is no hydration mismatch.
 */
export function HolidaySnow() {
  const active = useSyncExternalStore(subscribeSeason, isHolidaySeason, () => false);
  const pillVisible = useSyncExternalStore(subscribePrefs, readPillVisible, () => true);

  if (!active || !pillVisible) return null;

  return (
    <div
      role="status"
      aria-label="Happy Holidays from sol.new"
      className="relative z-[46] flex items-center justify-center gap-1 border-b border-violet-500/20 bg-violet-500/[0.07] dark:bg-violet-500/[0.10] px-3 py-1 text-[12px] font-medium text-zinc-800 dark:text-white/85"
    >
      <span aria-hidden="true" className="text-violet-600 dark:text-violet-300">❄</span>
      <span className="whitespace-nowrap">Happy Holidays</span>
      <span aria-hidden="true" className="text-violet-600 dark:text-violet-300">❄</span>
      <button
        type="button"
        onClick={() => write(PILL_KEY, "1")}
        aria-label="Dismiss holiday message"
        className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-zinc-500 dark:text-white/50 transition-colors hover:bg-zinc-900/10 dark:hover:bg-white/10"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
