"use client";

import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";

/**
 * The one primary call-to-action on the sol.new home screens: Create.
 * Everything else next to it should be visually secondary.
 *
 * - `hero`: for the dark marketing splash (white pill).
 * - `app`: for the light/dark app home (crisp tactile pill with subtle violet sheen).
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
      ? "bg-white text-zinc-950 hover:bg-zinc-200 shadow-[0_8px_28px_rgba(124,58,237,0.3)]"
      : "bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 shadow-[0_6px_22px_rgba(124,58,237,0.22)] ring-1 ring-inset ring-white/10";
  const hintCls =
    variant === "hero" ? "text-white/50" : "text-zinc-500 dark:text-zinc-400";

  return (
    <div className={`flex flex-col gap-2 ${className}`.trim()}>
      <Link
        href="/create"
        data-primary-cta="create"
        className={`group inline-flex items-center justify-center gap-2 rounded-full font-bold touch-manipulation select-none active:scale-[0.98] transition min-h-[52px] px-7 text-base w-full ${fullWidth ? "" : "sm:w-auto"} ${btn}`}
      >
        <Sparkles className="w-5 h-5 text-violet-400 dark:text-violet-600" aria-hidden />
        {label}
        <ArrowRight className="w-5 h-5 group-hover:translate-x-0.5 transition-transform" aria-hidden />
      </Link>
      {showHint && <p className={`text-xs ${hintCls}`}>{hint}</p>}
    </div>
  );
}
