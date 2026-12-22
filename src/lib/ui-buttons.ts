/**
 * Shared "@soldotnew" style button classes: tactile pill geometry, high contrast,
 * >=40px tap targets, obsidian/brushed-silver surfaces and violet focus rings.
 */
const base =
  "inline-flex items-center justify-center gap-2 rounded-full touch-manipulation select-none whitespace-nowrap transition active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:pointer-events-none";

/** Solid white (dark mode) / obsidian (light mode) pill: the primary action. */
export const btnPrimary = `${base} min-h-[48px] px-6 font-bold bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 shadow-sm`;

/** Tactile brushed-silver outlined pill: secondary actions and navigation. */
export const btnSecondary = `${base} min-h-[44px] px-4 font-semibold text-zinc-900 dark:text-zinc-50 bg-white/80 hover:bg-zinc-100 border border-zinc-900/12 dark:bg-[#151221]/90 dark:hover:bg-[#1d182e] dark:border-white/[0.12]`;

/** Compact pill: utility links (Back, Home, All tokens, Token page, See all). */
export const btnUtility = `${base} min-h-[40px] px-3.5 text-sm font-medium text-zinc-700 dark:text-zinc-200 bg-white/75 hover:bg-zinc-100 border border-zinc-900/10 dark:bg-[#13101e] dark:hover:bg-[#1b172a] dark:border-white/[0.11]`;

export const btnFull = "w-full";
