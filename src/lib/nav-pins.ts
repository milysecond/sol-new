/**
 * User-pinned favourite menu items.
 *
 * Users can pin tools from any "More" menu; pinned tools show up in the
 * desktop left rail and in a "Pinned" group at the top of every More menu.
 * Stored per device in localStorage, synced across nav components on the
 * page (custom event) and across tabs (storage event).
 */
import { useCallback, useSyncExternalStore } from "react";
import { NAV_BY_HREF, SIDEBAR_PRIMARY, type SidebarEntry } from "./nav-catalog";

export const PINNED_NAV_KEY = "sol.new.pinnedNav.v1";
export const PINNED_NAV_EVENT = "sol-new-nav-pins-changed";
/** Keep the rail tidy: at most this many pinned tools. */
export const MAX_PINNED_NAV_ITEMS = 6;

const PRIMARY = new Set(SIDEBAR_PRIMARY.map((p) => p.href));

/** Normalise "/gift/", "gift", "/gift?x=1#y" → "/gift". */
export function normalizeNavHref(href: unknown): string | null {
  if (typeof href !== "string") return null;
  let h = href.trim();
  if (!h) return null;
  h = h.split(/[?#]/)[0];
  if (!h.startsWith("/")) h = "/" + h;
  if (h.length > 1) h = h.replace(/\/+$/, "");
  return h || "/";
}

/** A tool can be pinned if it is in the catalog and not already a primary rail item. */
export function isPinnableNavHref(href: unknown): boolean {
  const h = normalizeNavHref(href);
  return !!h && NAV_BY_HREF.has(h) && !PRIMARY.has(h);
}

/** Keep only known, pinnable, unique hrefs, in order, capped at the max. */
export function sanitizePins(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const raw of input) {
    const h = normalizeNavHref(raw);
    if (!h || !isPinnableNavHref(h) || out.includes(h)) continue;
    out.push(h);
    if (out.length >= MAX_PINNED_NAV_ITEMS) break;
  }
  return out;
}

/** Parse the stored JSON string (or null) into a clean pin list. */
export function parsePins(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    return sanitizePins(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Pin if absent, unpin if present. Unknown / primary hrefs are ignored.
 * When already at MAX_PINNED_NAV_ITEMS, adding is a no-op (returns same list).
 */
export function togglePin(pins: readonly string[], href: string): string[] {
  const clean = sanitizePins([...pins]);
  const h = normalizeNavHref(href);
  if (!h || !isPinnableNavHref(h)) return clean;
  if (clean.includes(h)) return clean.filter((x) => x !== h);
  if (clean.length >= MAX_PINNED_NAV_ITEMS) return clean;
  return [...clean, h];
}

export function isPinLimitReached(pins: readonly string[]): boolean {
  return pins.length >= MAX_PINNED_NAV_ITEMS;
}

/** Resolve pinned hrefs to sidebar entries (label + icon). */
export function pinnedNavEntries(hrefs: readonly string[]): SidebarEntry[] {
  return hrefs.flatMap((href) => {
    const it = NAV_BY_HREF.get(href);
    return it ? [{ href, label: it.label, icon: it.icon }] : [];
  });
}

/* ------------------------------------------------------------------ */
/* Client store                                                        */
/* ------------------------------------------------------------------ */

const EMPTY: readonly string[] = Object.freeze([]);
let cacheRaw: string | null | undefined;
let cacheVal: readonly string[] = EMPTY;

function readSnapshot(): readonly string[] {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PINNED_NAV_KEY);
  } catch {
    raw = null;
  }
  if (raw === cacheRaw) return cacheVal;
  cacheRaw = raw;
  const parsed = parsePins(raw);
  cacheVal = parsed.length ? Object.freeze(parsed) : EMPTY;
  return cacheVal;
}

function getServerSnapshot(): readonly string[] {
  return EMPTY;
}

function subscribe(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === PINNED_NAV_KEY) cb();
  };
  window.addEventListener(PINNED_NAV_EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PINNED_NAV_EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

function writePins(next: readonly string[]) {
  if (typeof window === "undefined") return;
  try {
    if (next.length === 0) window.localStorage.removeItem(PINNED_NAV_KEY);
    else window.localStorage.setItem(PINNED_NAV_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked */
  }
  try {
    window.dispatchEvent(new CustomEvent(PINNED_NAV_EVENT, { detail: [...next] }));
  } catch {
    /* ignore */
  }
}

export function usePinnedNav() {
  const pinnedHrefs = useSyncExternalStore(subscribe, readSnapshot, getServerSnapshot);
  const isPinned = useCallback(
    (href: string) => {
      const h = normalizeNavHref(href);
      return !!h && pinnedHrefs.includes(h);
    },
    [pinnedHrefs],
  );
  const toggle = useCallback((href: string) => {
    const cur = readSnapshot();
    const next = togglePin(cur, href);
    if (next.length === cur.length && next.every((h, i) => h === cur[i])) return;
    writePins(next);
  }, []);
  const clearPins = useCallback(() => {
    if (readSnapshot().length === 0) return;
    writePins([]);
  }, []);
  return {
    pinnedHrefs,
    isPinned,
    togglePin: toggle,
    clearPins,
    limitReached: pinnedHrefs.length >= MAX_PINNED_NAV_ITEMS,
  };
}
