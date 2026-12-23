"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  ChevronDown,
  CircleEllipsis,
  Rocket,
  Search,
  Settings,
  X,
} from "lucide-react";
import {
  NAV_ITEMS,
  filterNav,
  sidebarMoreGroups,
  sidebarPrimaryItems,
  sortNavAlpha,
  type SidebarEntry,
} from "@/lib/nav-catalog";
import { pinnedNavEntries, usePinnedNav } from "@/lib/nav-pins";
import { NavPinButton } from "@/components/nav-pin-button";
import { useWallet } from "@/lib/wallet-context";
import { formatSol, useHideBalances } from "@/lib/privacy";
import { SolBalance } from "@/components/sol-balance";
import { SocialLinks } from "@/components/social-links";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * X-style left slide-over drawer (phones / tablets).
 * Top: wallet summary. Then the sorted primary list, an expandable "More"
 * holding every other tool, and Settings / socials at the bottom.
 */
export function AppSideNav({
  open,
  onClose,
  isActive,
  topOffset = 0,
}: {
  open: boolean;
  onClose: () => void;
  isActive: (href: string) => boolean;
  /** px from top of viewport (0 = full-height X-style drawer) */
  topOffset?: number;
}) {
  const { publicKey, balance, walletLabel, walletKind, connect, loading } =
    useWallet();
  const [hideBalances] = useHideBalances();
  const [q, setQ] = useState("");
  const [portalReady, setPortalReady] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { pinnedHrefs } = usePinnedNav();
  const pinned = useMemo(() => pinnedNavEntries(pinnedHrefs), [pinnedHrefs]);

  // Focus the search input every time this opens (after mount/animation),
  // without scrolling the page. Pending frames are cancelled on close/unmount.
  useEffect(() => {
    if (!(open && portalReady)) return;
    const focus = () => searchRef.current?.focus({ preventScroll: true });
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      focus();
      raf2 = requestAnimationFrame(() => {
        if (document.activeElement !== searchRef.current) focus();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [open, portalReady]);

  useEffect(() => setPortalReady(true), []);

  useEffect(() => {
    if (!open) {
      setQ("");
      setMoreOpen(false);
      return;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const primary = useMemo(() => sidebarPrimaryItems(), []);
  const groups = useMemo(() => sidebarMoreGroups(), []);

  if (!portalReady) return null;

  const bal = balance == null ? null : formatSol(hideBalances, balance, 3);
  const shortPk = publicKey
    ? publicKey.slice(0, 4) + "…" + publicKey.slice(-4)
    : null;
  const name =
    walletLabel && walletLabel.trim()
      ? walletLabel
      : publicKey
        ? walletKind === "external"
          ? "External wallet"
          : "Passkey wallet"
        : "Connect wallet";
  const top = Math.max(0, topOffset);
  const searching = q.trim().length > 0;
  const moreHasActive = groups.some((g) => g.items.some((i) => isActive(i.href)));

  let body: React.ReactNode;
  if (searching) {
    const list = sortNavAlpha(filterNav(NAV_ITEMS, q));
    body = (
      <div className="px-2 pb-4">
        <p className="px-4 py-2 text-[11px] uppercase tracking-wide text-gray-400 dark:text-white/35">
          {list.length} result{list.length === 1 ? "" : "s"}
        </p>
        {list.length === 0 ? (
          <p className="px-3 py-8 text-sm text-gray-500 text-center">No matches</p>
        ) : (
          list.map((item) => (
            <SideRow
              key={item.href}
              item={{ href: item.href, label: item.label, icon: item.icon }}
              active={isActive(item.href)}
              onNavigate={onClose}
              pinnable
            />
          ))
        )}
      </div>
    );
  } else {
    body = (
      <div className="px-2 pb-4">
        {pinned.length > 0 && (
          <nav aria-label="Pinned" data-testid="drawer-pinned" className="flex flex-col gap-0.5 pt-1 pb-1 mb-1 border-b border-black/5 dark:border-white/10">
            <p className="px-5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-500 dark:text-purple-300/80">
              Pinned
            </p>
            {pinned.map((item) => (
              <SideRow
                key={"pinned-" + item.href}
                item={item}
                active={isActive(item.href)}
                onNavigate={onClose}
                pinnable
              />
            ))}
          </nav>
        )}
        <nav aria-label="Primary" className="flex flex-col gap-0.5 pt-1">
          {primary.map((item) => (
            <SideRow
              key={item.href}
              item={item}
              active={isActive(item.href)}
              onNavigate={onClose}
              big
            />
          ))}
          <button
            type="button"
            data-testid="drawer-more"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            className={
              "flex items-center gap-5 mx-1 px-4 min-h-[50px] rounded-full transition touch-manipulation cursor-pointer text-left " +
              (moreHasActive && !moreOpen
                ? "text-gray-900 dark:text-white"
                : "text-gray-800 dark:text-white/90 hover:bg-black/5 dark:hover:bg-white/10")
            }
          >
            <CircleEllipsis
              size={25}
              strokeWidth={moreHasActive ? 2.5 : 2}
              className="shrink-0"
            />
            <span
              className={
                "flex-1 text-[19px] leading-none " +
                (moreHasActive ? "font-bold" : "font-normal")
              }
            >
              More
            </span>
            <ChevronDown
              size={18}
              className={
                "text-gray-400 transition-transform " + (moreOpen ? "rotate-180" : "")
              }
            />
          </button>
        </nav>

        <AnimatePresence initial={false}>
        {moreOpen && (
          <motion.div
            key="drawer-more-tools"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
            className="overflow-hidden"
          >
          <div className="mt-1 mb-2 ml-3 border-l border-black/10 dark:border-white/10 pl-1">
            {groups.map((g) => (
              <div key={g.title} className="pt-2">
                <p className="px-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-white/35">
                  {g.title}
                </p>
                {g.items.map((item) => (
                  <SideRow
                    key={item.href}
                    item={item}
                    active={isActive(item.href)}
                    onNavigate={onClose}
                    pinnable
                  />
                ))}
              </div>
            ))}
          </div>
          </motion.div>
        )}
        </AnimatePresence>

        <div className="mt-3 px-1">
          <Link
            href="/token"
            onClick={onClose}
            className="flex items-center justify-center gap-2 w-full min-h-[48px] rounded-full bg-[#7c3aed] hover:bg-[#6d28d9] text-white font-bold text-[16px] transition active:scale-[0.98]"
          >
            <Rocket size={19} />
            Launch token
          </Link>
        </div>
      </div>
    );
  }

  return createPortal(
    <AnimatePresence>
      {open && (
      <motion.button
        key="drawer-backdrop"
        type="button"
        aria-label="Close menu"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className="fixed left-0 right-0 bottom-0 z-[200] bg-black/45"
        style={{ top }}
        onClick={onClose}
      />
      )}
      {open && (
      <motion.aside
        key="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label="App menu"
        initial={{ x: "-100%" }}
        animate={{ x: 0 }}
        exit={{ x: "-100%" }}
        transition={{ type: "spring", stiffness: 460, damping: 42, mass: 0.9 }}
        className="fixed left-0 bottom-0 z-[210] w-[min(86vw,320px)] max-w-full bg-white dark:bg-black border-r border-black/10 dark:border-white/10 shadow-2xl flex flex-col"
        style={{ top }}
      >
        {/* Wallet / account summary */}
        <div className="shrink-0 border-b border-black/10 dark:border-white/10 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
          <div className="flex items-start justify-between gap-2">
            {publicKey ? (
              <Link
                href="/wallet"
                onClick={onClose}
                className="min-w-0 flex items-center gap-3"
              >
                <span className="w-11 h-11 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center text-white font-bold text-sm shrink-0">
                  {publicKey.slice(0, 2).toUpperCase()}
                </span>
                <span className="min-w-0 block">
                  <span className="block text-[16px] font-bold text-gray-900 dark:text-white truncate">
                    {name}
                  </span>
                  <span className="block text-[13px] text-gray-500 dark:text-white/50 font-mono truncate">
                    {shortPk}
                  </span>
                </span>
              </Link>
            ) : (
              <div className="min-w-0 flex items-center gap-3">
                <span className="w-11 h-11 rounded-full border border-black/15 dark:border-white/20 flex items-center justify-center text-gray-800 dark:text-white font-bold shrink-0">
                  S
                </span>
                <span className="min-w-0 block">
                  <span className="block text-[16px] font-bold text-gray-900 dark:text-white truncate">
                    Welcome
                  </span>
                  <span className="block text-[13px] text-gray-500 dark:text-white/50 truncate">
                    Passkey wallet · Face ID
                  </span>
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-gray-500 dark:text-white/60 min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
          {publicKey ? (
            <p className="mt-3 text-[15px] text-gray-900 dark:text-white">
              <span className="font-bold font-mono">
                {bal != null ? (
                  <SolBalance sol={balance} solText={bal} hide={hideBalances} />
                ) : (
                  "…"
                )}
              </span>{" "}
              <span className="text-gray-500 dark:text-white/50">balance</span>
            </p>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                void connect();
              }}
              disabled={loading}
              className="mt-3 w-full min-h-[42px] rounded-full bg-black text-white dark:bg-white dark:text-black font-bold text-[15px] transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {loading ? "Connecting…" : "Connect wallet"}
            </button>
          )}
        </div>

        <div className="shrink-0 px-3 py-2">
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
            />
            <input
              ref={searchRef}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search tools…"
              autoComplete="off"
              aria-label="Search tools"
              className="w-full rounded-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 pl-9 pr-3 py-2 text-[15px] text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:border-purple-400/50"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain">{body}</div>

        <div className="shrink-0 border-t border-black/10 dark:border-white/10 px-3 py-2 safe-bottom flex items-center justify-between gap-2">
          <Link
            href="/wallet/settings"
            onClick={onClose}
            className="inline-flex items-center gap-2 px-3 min-h-[40px] rounded-full text-[15px] text-gray-800 dark:text-white/85 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Settings size={18} />
            Settings
          </Link>
          <div className="flex items-center gap-1">
            <SocialLinks />
            <ThemeToggle />
          </div>
        </div>
      </motion.aside>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function SideRow({
  item,
  active,
  onNavigate,
  big = false,
  pinnable = false,
}: {
  item: SidebarEntry;
  active: boolean;
  onNavigate: () => void;
  big?: boolean;
  /** Show the pin / unpin toggle beside the link (primary items render none). */
  pinnable?: boolean;
}) {
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={
        "flex items-center rounded-full transition touch-manipulation active:scale-[0.99] " +
        (pinnable
          ? "flex-1 min-w-0 ml-1 " + (big ? "gap-5 px-4 min-h-[50px] " : "gap-3 px-4 min-h-[44px] ")
          : "mx-1 " + (big ? "gap-5 px-4 min-h-[50px] " : "gap-3 px-4 min-h-[44px] ")) +
        (active
          ? "text-gray-900 dark:text-white"
          : "text-gray-800 dark:text-white/90 hover:bg-black/5 dark:hover:bg-white/10")
      }
    >
      <Icon
        size={big ? 25 : 20}
        strokeWidth={active ? 2.75 : 2}
        className="shrink-0"
      />
      <span
        className={
          "truncate leading-tight " +
          (big ? "text-[19px] " : "text-[15px] ") +
          (active ? "font-bold" : "font-normal")
        }
      >
        {item.label}
      </span>
    </Link>
  );
  if (!pinnable) return link;
  return (
    <div className="flex items-center">
      {link}
      <NavPinButton href={item.href} label={item.label} className="h-10 w-10 mr-1" size={17} />
    </div>
  );
}
