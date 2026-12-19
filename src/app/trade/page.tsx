"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { useBrand } from "@/components/terminal/terminal-shell";
import { TokenLogo, ChangePill, ErrorBox } from "@/components/terminal/terminal-ui";
import { fmtNum, fmtUsd, isMintLike, terminal, tokensForTab, type ListTab, type TerminalToken } from "@/lib/vibed-terminal";

const TABS: { id: ListTab; label: string }[] = [
  { id: "trending", label: "Trending" },
  { id: "new", label: "New" },
  { id: "stocks", label: "Stocks" },
];

function RowSkeleton() {
  return (
    <div className="flex min-h-[64px] items-center gap-3 px-3 py-2" aria-hidden="true">
      <span className="h-10 w-10 animate-pulse rounded-full bg-white/10" />
      <span className="flex-1 space-y-2">
        <span className="block h-3.5 w-20 animate-pulse rounded bg-white/10" />
        <span className="block h-3 w-32 animate-pulse rounded bg-white/[0.07]" />
      </span>
      <span className="space-y-2 text-right">
        <span className="ml-auto block h-3.5 w-16 animate-pulse rounded bg-white/10" />
        <span className="ml-auto block h-3 w-12 animate-pulse rounded bg-white/[0.07]" />
      </span>
    </div>
  );
}

function TokenRow({ t, onOpen }: { t: TerminalToken; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid min-h-[64px] w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-white/[0.05] active:bg-white/[0.08] sm:grid-cols-[auto_1.4fr_1fr_0.8fr_1fr_1fr]"
    >
      <TokenLogo src={t.logo} symbol={t.symbol} />
      <span className="min-w-0">
        <span className="block truncate font-bold">{t.symbol}</span>
        <span className="block truncate text-xs text-white/50 sm:hidden">
          MC {fmtUsd(t.mcap, true)} · Vol {fmtUsd(t.volume24h, true)}
        </span>
        <span className="hidden truncate text-xs text-white/50 sm:block">{t.name}</span>
      </span>
      <span className="text-right sm:hidden">
        <span className="block font-semibold tabular-nums">{t.price != null ? "$" + fmtNum(t.price) : "—"}</span>
        <ChangePill value={t.change24h} />
      </span>
      <span className="hidden text-right font-semibold tabular-nums sm:block">{t.price != null ? "$" + fmtNum(t.price) : "—"}</span>
      <span className="hidden text-right sm:block">
        <ChangePill value={t.change24h} />
      </span>
      <span className="hidden text-right tabular-nums text-white/80 sm:block">{fmtUsd(t.mcap, true)}</span>
      <span className="hidden text-right tabular-nums text-white/80 sm:block">{fmtUsd(t.volume24h, true)}</span>
    </button>
  );
}

let lastGoodTokens: TerminalToken[] | null = null;

export default function TradeListPage() {
  const router = useRouter();
  const { accent } = useBrand();
  // Last good list survives remounts (route re-entry, parent re-render), so a
  // background refresh never drops the page back to skeletons.
  const [all, setAllState] = useState<TerminalToken[] | null>(() => lastGoodTokens);
  const setAll = useCallback((next: TerminalToken[]) => {
    // Ignore an empty refresh payload when we already have tokens on screen.
    if (Array.isArray(next) && next.length === 0 && lastGoodTokens && lastGoodTokens.length > 0) return;
    if (Array.isArray(next)) lastGoodTokens = next;
    setAllState(Array.isArray(next) ? next : lastGoodTokens);
  }, []);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<ListTab>("trending");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<TerminalToken[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const searchAc = useRef<AbortController | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    terminal
      .tokens(ac.signal)
      .then(setAll)
      .catch((e: Error) => e.name !== "AbortError" && setErr(e.message));
    const id = setInterval(() => {
      terminal.tokens().then(setAll).catch(() => {});
    }, 30_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [reload, setAll]);

  useEffect(() => {
    const term = q.trim();
    searchAc.current?.abort();
    if (term.length < 2) return;
    const ac = new AbortController();
    searchAc.current = ac;
    const id = setTimeout(() => {
      terminal
        .search(term.slice(0, 64), ac.signal)
        .then((r) => {
          setResults(r);
          setSearchErr(null);
        })
        .catch((e: Error) => e.name !== "AbortError" && setSearchErr(e.message))
        .finally(() => !ac.signal.aborted && setSearching(false));
    }, 300);
    return () => {
      clearTimeout(id);
      ac.abort();
    };
  }, [q]);

  const onQuery = (v: string) => {
    setQ(v);
    setSearchErr(null);
    if (v.trim().length < 2) {
      setResults(null);
      setSearching(false);
    } else setSearching(true);
  };

  const rows = useMemo(() => (all ? tokensForTab(all, tab) : null), [all, tab]);
  const open = (mint: string) => router.push("/trade/" + mint);
  const showSearch = q.trim().length >= 2;

  return (
    <div className="space-y-4">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (isMintLike(q)) open(q.trim());
        }}
        className="relative"
      >
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40" />
        <input
          value={q}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search name, symbol or contract address"
          aria-label="Search tokens"
          inputMode="search"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="min-h-[52px] w-full rounded-full border border-white/12 bg-white/[0.05] pl-11 pr-12 text-base text-white placeholder:text-white/35 focus:outline-none focus:ring-2"
          style={{ ["--tw-ring-color" as string]: accent }}
        />
        {q && (
          <button type="button" onClick={() => onQuery("")} aria-label="Clear search" className="absolute right-1.5 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white/60 hover:bg-white/10">
            <X size={18} />
          </button>
        )}
      </form>

      {showSearch ? (
        <section aria-label="Search results" className="rounded-3xl border border-white/10 bg-white/[0.02] p-1.5">
          {searchErr ? (
            <ErrorBox msg={searchErr} />
          ) : searching && !results ? (
            Array.from({ length: 4 }).map((_, i) => <RowSkeleton key={i} />)
          ) : results && results.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-white/50">No tokens found for “{q.trim()}”.</p>
          ) : (
            results?.map((t) => <TokenRow key={t.mint} t={t} onOpen={() => open(t.mint)} />)
          )}
        </section>
      ) : (
        <>
          <div role="tablist" aria-label="Token lists" className="flex gap-2 overflow-x-auto">
            {TABS.map((t) => {
              const on = t.id === tab;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTab(t.id)}
                  className={"min-h-[44px] rounded-full px-5 text-sm font-bold transition " + (on ? "text-white" : "bg-white/[0.06] text-white/70 hover:bg-white/[0.1]")}
                  style={on ? { background: accent } : undefined}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
          <section aria-label={tab + " tokens"} className="rounded-3xl border border-white/10 bg-white/[0.02] p-1.5">
            <div className="hidden grid-cols-[auto_1.4fr_1fr_0.8fr_1fr_1fr] gap-3 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-white/40 sm:grid">
              <span className="w-10" />
              <span>Token</span>
              <span className="text-right">Price</span>
              <span className="text-right">24h</span>
              <span className="text-right">Market cap</span>
              <span className="text-right">Volume 24h</span>
            </div>
            {err ? (
              <ErrorBox msg={err} onRetry={() => {
                  setErr(null);
                  setReload((n) => n + 1);
                }} />
            ) : !rows ? (
              Array.from({ length: 8 }).map((_, i) => <RowSkeleton key={i} />)
            ) : rows.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-white/50">Nothing here yet.</p>
            ) : (
              rows.map((t) => <TokenRow key={t.mint} t={t} onOpen={() => open(t.mint)} />)
            )}
          </section>
        </>
      )}
    </div>
  );
}
