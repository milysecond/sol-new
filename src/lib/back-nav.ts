/**
 * Shared "go back" logic for every page.
 *
 * - If the user got here from another sol.new page in this tab, `router.back()`.
 * - Otherwise (direct landing, deep link, external referrer) go to "/" so
 *   nobody is ever stranded on a page with nowhere to go.
 */

/** Where back lands when there is no in-app history. */
export const BACK_FALLBACK = "/";

/**
 * Routes that ARE the home screen (no back control). `/` is rewritten by
 * middleware to /onboard (first visit) or /wallet/get (returning), so those
 * two are treated as home too — back to "/" from them would be a no-op.
 */
const HOME_PATHS = new Set(["/", "/home", "/welcome", "/onboard", "/wallet", "/wallet/get"]);

export function isHomePath(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return HOME_PATHS.has(p);
}

/** Number of client-side route changes seen since this document loaded. */
let inAppNavCount = 0;

export function markInAppNavigation(): void {
  inAppNavCount += 1;
}

function sameOriginReferrer(): boolean {
  try {
    return !!document.referrer && new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}

/** True when `router.back()` will stay inside sol.new. */
export function canGoBackInApp(): boolean {
  if (typeof window === "undefined") return false;
  if (window.history.length <= 1) return false;
  return inAppNavCount > 0 || sameOriginReferrer();
}

export function goBack(router: { back: () => void; push: (href: string) => void }): void {
  if (canGoBackInApp()) router.back();
  else router.push(BACK_FALLBACK);
}
