"use client";

import { useRouter, usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { goBack, isHomePath } from "@/lib/back-nav";
import { useRegisterPageBack } from "@/components/back-nav";

/**
 * Back control used inside page headers (Navbar, Starter, Clip).
 * Sits after the logo (logo stays leftmost for menu activation).
 * Registers itself so the global <BackNav /> fallback bar stays hidden
 * on pages that already show one — no double bars.
 */
export function PageBack({ className = "" }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const isHome = isHomePath(pathname);
  useRegisterPageBack(!isHome);

  if (isHome) return null;

  return (
    <button
      type="button"
      onClick={() => goBack(router)}
      aria-label="Go back"
      className={`inline-flex items-center justify-center shrink-0 h-9 w-9 sm:h-10 sm:w-auto sm:min-w-[40px] sm:px-2.5 rounded-full sm:rounded-xl text-sm text-gray-600 dark:text-white/70 hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition cursor-pointer border border-transparent hover:border-black/10 dark:hover:border-white/10 ${className}`}
    >
      <ArrowLeft size={18} strokeWidth={2.25} />
      <span className="hidden sm:inline font-medium ml-1">Back</span>
    </button>
  );
}
