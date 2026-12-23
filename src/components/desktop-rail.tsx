"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleEllipsis, Rocket, Search, Settings } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  NAV_ITEMS,
  filterNav,
  sidebarMoreGroups,
  sidebarPrimaryItems,
  sortNavAlpha,
  type SidebarEntry,
} from "@/lib/nav-catalog";
import { isNavActive } from "@/lib/nav-active";
import { pinnedNavEntries, usePinnedNav } from "@/lib/nav-pins";
import { NavPinButton } from "@/components/nav-pin-button";
import { useWallet } from "@/lib/wallet-context";
import { formatSol, useHideBalances } from "@/lib/privacy";
import { SolBalance } from "@/components/sol-balance";

/**
 * X-style persistent left rail (md+). Icon-only on md–lg, full labels on xl+.
 * Primary items are sorted by journey; every other tool lives under "More".
 */
export function DesktopRail({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();
  const { publicKey, balance, walletLabel, walletKind, connect, loading } =
    useWallet();
  const [hideBalances] = useHideBalances();
  // "More" is open only on the route it was opened from, so navigation closes it.
  const [moreAt, setMoreAt] = useState<string | null>(null);
  const moreOpen = moreAt !== null && moreAt === pathname;
  const setMoreOpen = (v: boolean | ((p: boolean) => boolean)) => {
    const next = typeof v === "function" ? v(moreOpen) : v;
    setMoreAt(next ? pathname : null);
    if (!next) setQ("");
  };
  const [q, setQ] = useState("");
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const primary = useMemo(() => sidebarPrimaryItems(), []);
  const groups = useMemo(() => sidebarMoreGroups(), []);
  const { pinnedHrefs } = usePinnedNav();
  const pinned = useMemo(() => pinnedNavEntries(pinnedHrefs), [pinnedHrefs]);

  // Focus the search input every time this opens (after mount/animation),
  // without scrolling the page. Pending frames are cancelled on close/unmount.
  useEffect(() => {
    if (!moreOpen) return;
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
  }, [moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpen(false);
        moreBtnRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || moreBtnRef.current?.contains(t)) return;
      setMoreOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [moreOpen]);

  if (!enabled) return null;

  const active = (href: string) => isNavActive(pathname, href);
  const moreActive = groups.some((g) => g.items.some((i) => active(i.href)));
  const shortPk = publicKey
    ? publicKey.slice(0, 4) + "…" + publicKey.slice(-4)
    : null;
  const bal = balance == null ? null : formatSol(hideBalances, balance, 3);
  const name =
    walletLabel && walletLabel.trim()
      ? walletLabel
      : publicKey
        ? walletKind === "external"
          ? "External wallet"
          : "Passkey wallet"
        : "Connect wallet";

  const searching = q.trim().length > 0;
  const results = searching
    ? sortNavAlpha(filterNav(NAV_ITEMS, q)).map((i) => ({
        href: i.href,
        label: i.label,
        icon: i.icon,
      }))
    : [];

  return (
    <>
      <aside
        data-desktop-rail=""
        aria-label="Primary"
        className="hidden md:flex fixed left-0 top-0 bottom-0 z-[85] w-[76px] xl:w-[260px] flex-col border-r border-black/10 dark:border-white/10 bg-white dark:bg-black px-2 xl:px-3 py-2"
      >
        {/* Brand */}
        <div className="shrink-0 flex xl:justify-start justify-center">
          <Link
            href="/home"
            aria-label="sol.new home"
            className="inline-flex items-center gap-2 h-12 px-2 xl:pr-4 rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition"
          >
            <img src="/icon-192.png" alt="" className="w-8 h-8 rounded-lg" />
            <span className="hidden xl:inline text-[22px] font-bold tracking-tight text-gray-900 dark:text-white">
              sol<span className="text-purple-500 dark:text-purple-400">.new</span>
            </span>
          </Link>
        </div>

        {/* Nav */}
        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain mt-1 -mx-1 px-1">
          <ul className="flex flex-col gap-0.5">
            {primary.map((item) => (
              <li key={item.href} className="flex xl:justify-start justify-center">
                <RailItem item={item} active={active(item.href)} />
              </li>
            ))}
            {pinned.length > 0 && (
              <li aria-hidden="true" className="flex xl:justify-start justify-center py-1">
                <span className="block h-px w-8 xl:w-auto xl:mx-3 xl:flex-1 bg-black/10 dark:bg-white/10" />
              </li>
            )}
            {pinned.map((item) => (
              <li
                key={"pinned-" + item.href}
                data-testid="rail-pinned-item"
                className="flex xl:justify-start justify-center"
              >
                <RailItem item={item} active={active(item.href)} pinned />
              </li>
            ))}
            <li className="flex xl:justify-start justify-center relative">
              <button
                ref={moreBtnRef}
                type="button"
                data-testid="rail-more"
                onClick={() => setMoreOpen((v) => !v)}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                title="More"
                className={pillCls(moreActive || moreOpen)}
              >
                <CircleEllipsis
                  size={26}
                  strokeWidth={moreActive ? 2.5 : 2}
                  className="shrink-0"
                />
                <span
                  className={
                    "hidden xl:inline text-[19px] leading-none " +
                    (moreActive ? "font-bold" : "font-normal")
                  }
                >
                  More
                </span>
              </button>
            </li>
          </ul>

          {/* Primary CTA, like X's Post button */}
          <div className="mt-4 flex xl:justify-start justify-center">
            <motion.div whileTap={{ scale: 0.96 }} className="inline-flex xl:w-full xl:max-w-[230px] xl:justify-center">
            <Link
              href="/token"
              title="Launch token"
              aria-label="Launch token"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[#7c3aed] hover:bg-[#6d28d9] text-white font-bold transition active:scale-[0.98] h-12 w-12 xl:h-[52px] xl:w-full xl:max-w-[230px] shadow-[0_0_0_1px_rgba(168,85,247,0.35)]"
            >
              <Rocket size={22} className="xl:hidden" />
              <span className="hidden xl:inline text-[17px]">Launch token</span>
            </Link>
            </motion.div>
          </div>
        </nav>

        {/* Account / wallet pill */}
        <div className="shrink-0 pt-2 flex xl:justify-start justify-center">
          <motion.div whileTap={{ scale: 0.97 }} className="flex min-w-0 xl:w-full">
          {publicKey ? (
            <Link
              href="/wallet"
              title={name + " · " + shortPk}
              className="flex items-center gap-3 rounded-full p-2 xl:pr-4 xl:w-full hover:bg-black/5 dark:hover:bg-white/10 transition min-w-0"
            >
              <span className="w-10 h-10 shrink-0 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center text-white font-bold text-sm">
                {publicKey.slice(0, 2).toUpperCase()}
              </span>
              <span className="hidden xl:block min-w-0 flex-1">
                <span className="block text-[15px] font-bold leading-tight truncate text-gray-900 dark:text-white">
                  {name}
                </span>
                <span className="block text-[13px] leading-tight truncate text-gray-500 dark:text-white/50 font-mono">
                  {shortPk}
                  {bal != null && (
                    <>
                      {" · "}
                      <SolBalance sol={balance} solText={bal} hide={hideBalances} />
                    </>
                  )}
                </span>
              </span>
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void connect()}
              disabled={loading}
              title="Connect wallet"
              className="flex items-center gap-3 rounded-full p-2 xl:pr-4 xl:w-full hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer disabled:opacity-50 text-left"
            >
              <span className="w-10 h-10 shrink-0 rounded-full border border-black/15 dark:border-white/20 flex items-center justify-center text-gray-700 dark:text-white font-bold">
                S
              </span>
              <span className="hidden xl:block min-w-0 flex-1">
                <span className="block text-[15px] font-bold leading-tight text-gray-900 dark:text-white">
                  {loading ? "Connecting…" : "Connect wallet"}
                </span>
                <span className="block text-[13px] leading-tight text-gray-500 dark:text-white/50">
                  Passkey · Face ID
                </span>
              </span>
            </button>
          )}
          </motion.div>
        </div>
      </aside>

      {/* More popover */}
      <AnimatePresence>
      {moreOpen && (
        <motion.div
          key="rail-more-popover"
          initial={{ opacity: 0, scale: 0.94, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 6, transition: { duration: 0.12, ease: "easeIn" } }}
          transition={{ type: "spring", stiffness: 560, damping: 36, mass: 0.7 }}
          style={{ transformOrigin: "bottom left" }}
          ref={panelRef}
          role="menu"
          aria-label="More tools"
          data-testid="rail-more-menu"
          className="hidden md:flex fixed z-[95] left-[84px] xl:left-[268px] bottom-4 top-4 w-[min(560px,calc(100vw-390px))] xl:w-[min(560px,calc(100vw-300px))] flex-col rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-black shadow-[0_0_15px_rgba(255,255,255,0.08),0_8px_30px_rgba(0,0,0,0.5)] overflow-hidden"
        >
          <div className="shrink-0 px-3 pt-3 pb-2 border-b border-black/5 dark:border-white/10">
            <div className="relative">
              <Search
                size={16}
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
                className="w-full rounded-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 pl-10 pr-3 py-2.5 text-[15px] text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:border-purple-400/60"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto overscroll-contain px-2 py-2">
            {searching ? (
              results.length === 0 ? (
                <p className="px-3 py-8 text-sm text-center text-gray-500">No matches</p>
              ) : (
                <div className="grid grid-cols-2 gap-0.5">
                  {results.map((item) => (
                    <MoreRow
                      key={item.href}
                      item={item}
                      active={active(item.href)}
                      onNavigate={() => setMoreOpen(false)}
                      pinnable
                    />
                  ))}
                </div>
              )
            ) : (
              <>
                {pinned.length > 0 && (
                  <div className="pb-2" data-testid="rail-more-pinned">
                    <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-500 dark:text-purple-300/80">
                      Pinned
                    </p>
                    <div className="grid grid-cols-2 gap-0.5">
                      {pinned.map((item) => (
                        <MoreRow
                          key={"pinned-" + item.href}
                          item={item}
                          active={active(item.href)}
                          onNavigate={() => setMoreOpen(false)}
                          pinnable
                        />
                      ))}
                    </div>
                  </div>
                )}
                {groups.map((g) => (
                  <div key={g.title} className="pb-2">
                    <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-white/35">
                      {g.title}
                    </p>
                    <div className="grid grid-cols-2 gap-0.5">
                      {g.items.map((item) => (
                        <MoreRow
                          key={item.href}
                          item={item}
                          active={active(item.href)}
                          onNavigate={() => setMoreOpen(false)}
                          pinnable
                        />
                      ))}
                    </div>
                  </div>
                ))}
                <div className="border-t border-black/5 dark:border-white/10 pt-1">
                  <MoreRow
                    item={{ href: "/wallet/settings", label: "Settings", icon: Settings }}
                    active={active("/wallet/settings")}
                    onNavigate={() => setMoreOpen(false)}
                  />
                </div>
              </>
            )}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </>
  );
}

function pillCls(active: boolean) {
  return (
    "inline-flex items-center justify-center xl:justify-start gap-5 h-12 w-12 xl:w-auto xl:pl-3 xl:pr-6 rounded-full transition cursor-pointer touch-manipulation " +
    (active
      ? "text-gray-900 dark:text-white font-bold"
      : "text-gray-800 dark:text-white/90 hover:bg-black/5 dark:hover:bg-white/10")
  );
}

function RailItem({
  item,
  active,
  pinned = false,
}: {
  item: SidebarEntry;
  active: boolean;
  pinned?: boolean;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      title={pinned ? item.label + " (pinned)" : item.label}
      aria-current={active ? "page" : undefined}
      className={pillCls(active)}
    >
      <Icon size={26} strokeWidth={active ? 2.75 : 2} className="shrink-0" />
      <span
        className={
          "hidden xl:inline text-[19px] leading-none whitespace-nowrap " +
          (active ? "font-bold" : "font-normal")
        }
      >
        {item.label}
      </span>
    </Link>
  );
}

function MoreRow({
  item,
  active,
  onNavigate,
  pinnable = false,
}: {
  item: SidebarEntry;
  active: boolean;
  onNavigate: () => void;
  /** Show the pin / unpin toggle beside the link. */
  pinnable?: boolean;
}) {
  const Icon = item.icon;
  return (
    <div
      className={
        "flex items-center rounded-full transition " +
        (active
          ? "bg-black/5 dark:bg-white/10 text-gray-900 dark:text-white font-bold"
          : "text-gray-800 dark:text-white/85 hover:bg-black/5 dark:hover:bg-white/10")
      }
    >
      <Link
        href={item.href}
        role="menuitem"
        onClick={onNavigate}
        className="flex flex-1 min-w-0 items-center gap-3 pl-3 pr-1 min-h-[44px] rounded-full"
      >
        <Icon size={20} strokeWidth={active ? 2.5 : 2} className="shrink-0" />
        <span className="text-[15px] truncate">{item.label}</span>
      </Link>
      {pinnable && (
        <NavPinButton
          href={item.href}
          label={item.label}
          className="h-9 w-9 mr-0.5"
          size={16}
        />
      )}
    </div>
  );
}
