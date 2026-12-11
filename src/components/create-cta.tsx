"use client";

import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";

/**
 * The one primary call-to-action on the sol.new home screens: Create.
 * Everything else next to it should be visually secondary.
 *
 * - `hero`: for the dark marketing splash (white pill).
 * - `app`: for the light/dark app home (violet pill, full width on mobile).
 */
export function CreateCta({
  variant = "app",
  className = "",
  label = "Create",
  hint = "Make a token in seconds — free, no code.",
  showHint = true,
  fullWidth = false,
}: {
  variant?: "hero" | "app";
  className?: string;
  label?: string;
  hint?: string;
  showHint?: boolean;
  /** Always full width (also on desktop), e.g. inside narrow onboarding columns. */
  fullWidth?: boolean;
}) {
  const btn =
    variant === "hero"
      ? "bg-white text-black hover:bg-zinc-200"
      : "bg-black text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200";
  const hintCls =
    variant === "hero" ? "text-white/45" : "text-gray-500 dark:text-white/45";

  return (
    <div className={`flex flex-col gap-2 ${className}`.trim()}>
      <Link
        href="/create"
        data-primary-cta="create"
        className={`group inline-flex items-center justify-center gap-2 rounded-full font-bold touch-manipulation select-none active:scale-[0.98] transition min-h-[52px] px-7 text-base w-full ${fullWidth ? "" : "sm:w-auto"} ${btn}`}
      >
        <Sparkles className="w-5 h-5" aria-hidden />
        {label}
        <ArrowRight className="w-5 h-5 group-hover:translate-x-0.5 transition-transform" aria-hidden />
      </Link>
      {showHint && <p className={`text-xs ${hintCls}`}>{hint}</p>}
    </div>
  );
}
