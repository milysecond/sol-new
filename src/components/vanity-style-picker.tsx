"use client";

import { useEffect, useState } from "react";
import { AddressSkeleton } from "@/components/address-skeleton";

export type VanityCategoryOption = { id: string; label: string; kind?: "prefix" | "suffix"; available: number };

/**
 * Shared "Token address" vanity style picker (Random + every style listed by
 * /api/create/vanity). Used by all launch types so they stay in sync: the user
 * picks a style only; the server claims the next address in it at build time.
 */
export function useVanityCategories() {
  const [categories, setCategories] = useState<VanityCategoryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState("");
  useEffect(() => {
    let alive = true;
    fetch("/api/create/vanity", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok?: boolean; categories?: VanityCategoryOption[] }>)
      .then((j) => {
        if (alive && j.ok && Array.isArray(j.categories)) setCategories(j.categories);
      })
      .catch(() => {
        /* styles stay hidden; Random is used */
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { categories, loading, category, setCategory };
}

/** Curated default picks (after Random) shown when the picker is collapsible. */
const CURATED_IDS = ["NEW", "FA1R", "new", "meme", "coin", "token"];
const CURATED_COUNT = 8; // Random + 7 styles

export function VanityStylePicker({
  categories,
  loading,
  value,
  onChange,
  disabled,
  accent = "orange",
  testIdPrefix = "vanity",
  className = "",
  collapsible = false,
}: {
  categories: VanityCategoryOption[];
  loading: boolean;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  accent?: "orange" | "green" | "violet";
  testIdPrefix?: string;
  className?: string;
  /** Show ~8 curated picks plus a "More (+N)" / "Less" toggle (expands if a hidden style is selected). */
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!loading && categories.length === 0) return null;
  const onCls =
    accent === "violet"
      ? "border-[#8D54FF] bg-[#8D54FF]/10 text-[#7C3FF0] dark:text-[#b79bff]"
      : accent === "green"
      ? "border-green-500 bg-green-500/10 text-green-600 dark:text-green-400"
      : "border-orange-500 bg-orange-500/10 text-orange-600 dark:text-orange-400";
  const offCls =
    accent === "violet"
      ? "border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60 hover:border-[#8D54FF]/50"
      : accent === "green"
      ? "border-black/10 dark:border-white/15 text-gray-700 dark:text-white/75 hover:border-green-500/50"
      : "border-black/10 dark:border-white/10 text-gray-600 dark:text-white/60";
  return (
    <div data-testid={testIdPrefix + "-row"} className={"space-y-1.5 " + className}>
      <p className="text-xs font-medium text-gray-500 dark:text-white/50 mb-1.5">Token address</p>
      {loading && categories.length === 0 ? (
        <AddressSkeleton variant="chips" chips={16} label="Loading address styles" />
      ) : (
        <div
          className="flex flex-wrap gap-1.5"
          data-testid={testIdPrefix + "-cats"}
          role="radiogroup"
          aria-label="Token address style"
        >
          {visibleCategories(categories, collapsible, expanded, value).map((c) => {
            const on = value === c.id;
            return (
              <button
                key={c.id || "random"}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={disabled}
                data-testid={c.id ? testIdPrefix + "-cat" : testIdPrefix + "-random"}
                onClick={() => onChange(c.id)}
                className={
                  "rounded-full border px-3 py-1.5 text-xs font-semibold font-mono transition cursor-pointer disabled:opacity-50 " +
                  (on ? onCls : offCls)
                }
              >
                {c.label}
              </button>
            );
          })}
          {collapsible && categories.length + 1 > CURATED_COUNT && !hiddenSelected(categories, value) && (
            <button
              type="button"
              aria-expanded={expanded}
              data-testid={testIdPrefix + "-more"}
              onClick={() => setExpanded((v) => !v)}
              disabled={disabled}
              className="rounded-full border border-dashed border-black/20 dark:border-white/20 px-3 py-1.5 text-xs font-semibold text-gray-600 dark:text-white/65 transition cursor-pointer hover:border-[#8D54FF]/60 disabled:opacity-60"
            >
              {expanded
                ? "Less"
                : "More (+" + (categories.length + 1 - curatedList(categories).length) + ")"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function curatedList(categories: VanityCategoryOption[]): VanityCategoryOption[] {
  const all: VanityCategoryOption[] = [{ id: "", label: "Random", available: 0 } as VanityCategoryOption, ...categories];
  const picked: VanityCategoryOption[] = [all[0]];
  for (const id of CURATED_IDS) {
    const c = categories.find((x) => x.id === id);
    if (c && picked.length < CURATED_COUNT) picked.push(c);
  }
  for (const c of categories) {
    if (picked.length >= CURATED_COUNT) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked;
}

function hiddenSelected(categories: VanityCategoryOption[], value: string): boolean {
  return value !== "" && !curatedList(categories).some((c) => c.id === value);
}

function visibleCategories(
  categories: VanityCategoryOption[],
  collapsible: boolean,
  expanded: boolean,
  value: string,
): VanityCategoryOption[] {
  const all: VanityCategoryOption[] = [{ id: "", label: "Random", available: 0 } as VanityCategoryOption, ...categories];
  if (!collapsible || expanded || hiddenSelected(categories, value)) return all;
  return curatedList(categories);
}
