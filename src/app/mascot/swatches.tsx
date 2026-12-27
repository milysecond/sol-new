"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/lib/copy-text";

export type Swatch = {
  name: string;
  hex: string;
  use: string;
};

export function ColourSwatches({ swatches }: { swatches: Swatch[] }) {
  const [copied, setCopied] = useState<string | null>(null);

  async function onCopy(hex: string) {
    const ok = await copyText(hex, `${hex} copied`);
    if (!ok) return;
    setCopied(hex);
    window.setTimeout(() => setCopied((c) => (c === hex ? null : c)), 1500);
  }

  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {swatches.map((s, i) => {
        const isCopied = copied === s.hex;
        const lastOdd = i === swatches.length - 1 && swatches.length % 2 === 1;
        return (
          <li key={s.hex} className={lastOdd ? "sm:col-span-2" : undefined}>
            <button
              type="button"
              onClick={() => void onCopy(s.hex)}
              className="flex w-full min-h-[64px] items-center gap-3 rounded-2xl border border-black/10 bg-white px-3 py-2.5 text-left transition hover:border-[#8D54FF]/40 active:scale-[0.99] dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-[#8D54FF]/50"
              aria-label={`Copy ${s.name} ${s.hex}`}
            >
              <span
                className="h-11 w-11 shrink-0 rounded-xl border border-black/10 dark:border-white/15"
                style={{ backgroundColor: s.hex }}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold tracking-tight text-gray-900 dark:text-white">
                  {s.name}
                </span>
                <span className="mt-0.5 block font-mono text-xs text-gray-500 dark:text-white/45">
                  {s.hex}
                </span>
                <span className="mt-0.5 block text-xs text-gray-500 dark:text-white/40">
                  {s.use}
                </span>
              </span>
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.04] text-gray-600 dark:bg-white/[0.06] dark:text-white/70">
                {isCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
