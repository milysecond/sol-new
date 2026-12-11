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
      className={`inline-flex items-center justify-center shrink-0 h-10 w-10 sm:w-auto sm:px-3.5 rounded-full text-sm font-medium text-gray-700 dark:text-white/80 bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/15 touch-manipulation select-none active:scale-[0.97] transition cursor-pointer ${className}`}
    >
      <ArrowLeft size={18} strokeWidth={2.25} />
      <span className="hidden sm:inline font-medium ml-1">Back</span>
    </button>
  );
}
