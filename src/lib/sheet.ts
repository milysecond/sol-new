/**
 * Shared classes for mobile bottom sheets.
 *
 * The phone nav is z-[90] and the airdrop toast is z-[100], so sheets must
 * sit above both. `inset-0` / `bottom-0` plus `100vh` lands behind iOS
 * Safari's toolbar; pinning the overlay to `h-dvh` from the top keeps the
 * sheet in the dynamic viewport, and safe-area padding clears the home
 * indicator.
 */
export const SHEET_BACKDROP =
  "fixed inset-x-0 top-0 z-[110] h-dvh max-h-dvh flex flex-col justify-end sm:justify-center sm:items-center bg-black/50 backdrop-blur-sm";

export const SHEET_PANEL =
  "relative w-full sm:max-w-md max-h-[min(85dvh,100%)] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-zinc-950 border border-black/10 dark:border-white/10 shadow-xl flex flex-col overflow-hidden pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]";

export const SHEET_BODY =
  "min-h-0 flex-1 overflow-y-auto overscroll-contain p-2";
