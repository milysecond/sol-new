/**
 * Shared "new X" style button classes: pill shaped, high contrast, ≥40px tap
 * targets, tactile press state. Use on <Link>, <a> and <button> alike so every
 * action looks and feels like a real thumb-friendly button.
 */
const base =
  "inline-flex items-center justify-center gap-2 rounded-full touch-manipulation select-none whitespace-nowrap transition active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:pointer-events-none";

/** Solid white (dark mode) / black (light mode) pill: the primary action. */
export const btnPrimary = `${base} min-h-[48px] px-6 font-bold bg-black text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200`;

/** Tactile outlined pill: secondary actions and navigation. */
export const btnSecondary = `${base} min-h-[44px] px-4 font-semibold text-gray-900 dark:text-white bg-black/[0.04] hover:bg-black/[0.08] border border-black/15 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:border-white/15`;

/** Compact pill: utility links (Back, Home, All tokens, Token page, See all). */
export const btnUtility = `${base} min-h-[40px] px-3.5 text-sm font-medium text-gray-700 dark:text-white/80 bg-black/[0.03] hover:bg-black/[0.07] border border-black/10 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:border-white/15`;

export const btnFull = "w-full";
