"use client";

import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { goBack, isHomePath, markInAppNavigation } from "@/lib/back-nav";

type Registry = { register: () => () => void };
const BackRegistry = createContext<Registry | null>(null);

/** Called by header back buttons so the fallback bar knows not to render. */
export function useRegisterPageBack(active: boolean) {
  const reg = useContext(BackRegistry);
  useEffect(() => {
    if (!reg || !active) return;
    return reg.register();
  }, [reg, active]);
}

/**
 * Mounted once in the root layout. Guarantees every non-home page has a way
 * back: if the page already renders its own <PageBack /> (Navbar etc.) nothing
 * extra is drawn; otherwise a slim sticky bar with Back + Home is shown.
 */
export function BackNav({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [settledPath, setSettledPath] = useState<string | null>(null);
  const first = useRef(true);

  const register = useCallback(() => {
    setCount((c) => c + 1);
    return () => setCount((c) => Math.max(0, c - 1));
  }, []);

  // Count client-side navigations so we know whether router.back() stays in-app.
  useEffect(() => {
    if (first.current) {
      first.current = false;
    } else {
      markInAppNavigation();
    }
    // Give the page a beat to mount its own header back before we add a bar.
    const t = setTimeout(() => setSettledPath(pathname), 120);
    return () => clearTimeout(t);
  }, [pathname]);

  const showFallback = settledPath === pathname && count === 0 && !isHomePath(pathname);

  return (
    <BackRegistry.Provider value={{ register }}>
      {showFallback && (
        <div
          data-back-nav="fallback"
          className="sticky top-0 z-[80] border-b border-black/10 dark:border-white/10 bg-white/90 dark:bg-black/90 backdrop-blur-md safe-top"
        >
          <div className="mx-auto w-full max-w-5xl px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => goBack(router)}
              aria-label="Go back"
              className="inline-flex items-center justify-center gap-1 min-h-[40px] pl-3 pr-4 rounded-full text-sm font-semibold text-gray-900 dark:text-white bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/15 touch-manipulation select-none active:scale-[0.97] transition cursor-pointer"
            >
              <ArrowLeft size={18} strokeWidth={2.25} />
              Back
            </button>
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 min-h-[40px] pl-2.5 pr-4 rounded-full text-sm font-bold tracking-tight text-gray-900 dark:text-white bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/15 touch-manipulation select-none active:scale-[0.97] transition"
              aria-label="sol.new home"
            >
              <img src="/icon-192.png" alt="" className="w-6 h-6 rounded-md" />
              sol<span className="text-purple-500 dark:text-purple-400">.new</span>
            </Link>
          </div>
        </div>
      )}
      {children}
    </BackRegistry.Provider>
  );
}
