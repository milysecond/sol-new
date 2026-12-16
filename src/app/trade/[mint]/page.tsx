"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useBrand } from "@/components/terminal/terminal-shell";
import { ChangePill, ErrorBox, TokenLogo } from "@/components/terminal/terminal-ui";
import { PriceChart } from "@/components/terminal/price-chart";
import { TradePanel } from "@/components/terminal/trade-panel";
import { AddressSkeleton } from "@/components/address-skeleton";
import {
  fmtNum,
  fmtUsd,
  isMintLike,
  shortAddr,
  terminal,
  timeAgo,
  type Holder,
  type TerminalToken,
  type TerminalTrade,
} from "@/lib/vibed-terminal";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white/[0.04] px-3 py-2.5">
      <div className="text-xs text-white/50">{label}</div>
      <div className="mt-0.5 truncate font-bold tabular-nums">{value}</div>
    </div>
  );
}

function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-1" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex min-h-[48px] items-center gap-3 px-2">
          <span className="h-3.5 w-12 animate-pulse rounded bg-white/10" />
          <span className="h-3.5 flex-1 animate-pulse rounded bg-white/[0.07]" />
          <span className="h-3.5 w-14 animate-pulse rounded bg-white/10" />
        </div>
      ))}
    </div>
  );
}

function Trades({ mint, symbol }: { mint: string; symbol: string }) {
  const [rows, setRows] = useState<TerminalTrade[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    const load = (first: boolean) =>
      terminal
        .trades(mint, ac.signal)
        .then((r) => {
          setRows(r);
          setNow(Date.now());
          setErr(null);
        })
        .catch((e: Error) => first && e.name !== "AbortError" && setErr(e.message));
    load(true);
    const id = setInterval(() => load(false), 15_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [mint]);
  if (err) return <ErrorBox msg={err} />;
  if (!rows) return <ListSkeleton />;
  if (!rows.length) return <p className="py-6 text-center text-sm text-white/50">No trades yet.</p>;
  return (
    <ul className="divide-y divide-white/[0.06]">
      {rows.slice(0, 40).map((t) => (
        <li key={t.id + t.tx} className="flex min-h-[48px] items-center gap-3 px-2 text-sm">
          <span className={"w-10 font-bold uppercase " + (t.side === "buy" ? "text-emerald-400" : "text-red-400")}>{t.side}</span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold tabular-nums">{fmtUsd(t.usd)}</span>
            <span className="block truncate text-xs text-white/45">
              {fmtNum(t.amount, true)} {symbol} · {shortAddr(t.wallet)}
            </span>
          </span>
          <span className="text-xs text-white/45">{timeAgo(t.at, now)}</span>
          <a
            href={"https://solscan.io/tx/" + t.tx}
            target="_blank"
            rel="noreferrer"
            aria-label="View trade on Solscan"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
          >
            <ExternalLink size={15} />
          </a>
        </li>
      ))}
    </ul>
  );
}

function Holders({ mint }: { mint: string }) {
  const [rows, setRows] = useState<Holder[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    terminal
      .holders(mint, ac.signal)
      .then(setRows)
      .catch((e: Error) => e.name !== "AbortError" && setErr(e.message));
    return () => ac.abort();
  }, [mint]);
  if (err) return <ErrorBox msg={err} />;
  if (!rows) return <ListSkeleton />;
  if (!rows.length) return <p className="py-6 text-center text-sm text-white/50">No holder data yet.</p>;
  return (
    <ol className="divide-y divide-white/[0.06]">
      {rows.slice(0, 50).map((h, i) => (
        <li key={h.wallet} className="flex min-h-[48px] items-center gap-3 px-2 text-sm">
          <span className="w-7 text-white/40 tabular-nums">{i + 1}</span>
          <a
            href={"https://solscan.io/account/" + h.wallet}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 flex-1 truncate font-mono hover:underline"
          >
            {shortAddr(h.wallet)}
            {h.pool ? <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 font-sans text-xs text-white/70">Pool</span> : null}
            {h.label ? <span className="ml-2 font-sans text-xs text-white/50">{h.label}</span> : null}
          </a>
          <span className="text-white/60 tabular-nums">{fmtNum(h.amount, true)}</span>
          <span className="w-16 text-right font-semibold tabular-nums">{h.pct.toFixed(2)}%</span>
        </li>
      ))}
    </ol>
  );
}

export default function TokenTradePage() {
  const params = useParams<{ mint: string }>();
  const mint = decodeURIComponent(String(params?.mint || ""));
  const { accent } = useBrand();
  const [token, setToken] = useState<TerminalToken | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"trades" | "holders">("trades");
  const [copied, setCopied] = useState(false);
  const valid = isMintLike(mint);

  useEffect(() => {
    if (!valid) return;
    const ac = new AbortController();
    const load = (first: boolean) =>
      terminal
        .token(mint, ac.signal)
        .then((t) => {
          setToken(t);
          setErr(null);
        })
        .catch((e: Error) => first && e.name !== "AbortError" && setErr(e.message));
    load(true);
    const id = setInterval(() => load(false), 20_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [mint, valid]);

  useEffect(() => {
    if (token?.symbol) document.title = token.symbol + " " + (token.price != null ? "$" + fmtNum(token.price) : "") + " · Trade on sol.new";
  }, [token?.symbol, token?.price]);

  if (!valid) return <ErrorBox msg="That isn't a Solana token address." />;

  const copy = () => {
    navigator.clipboard?.writeText(mint).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="space-y-4">
      <section className="flex items-center gap-3">
        {token ? <TokenLogo src={token.logo} symbol={token.symbol} size={48} /> : <span className="h-12 w-12 animate-pulse rounded-full bg-white/10" />}
        <div className="min-w-0 flex-1">
          {token ? (
            <>
              <h1 className="truncate text-xl font-extrabold">
                {token.symbol} <span className="text-sm font-medium text-white/50">{token.name}</span>
              </h1>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tabular-nums">{token.price != null ? "$" + fmtNum(token.price) : "—"}</span>
                <ChangePill value={token.change24h} />
              </div>
            </>
          ) : err ? null : (
            <div className="space-y-2">
              <span className="block h-5 w-28 animate-pulse rounded bg-white/10" />
              <span className="block h-6 w-40 animate-pulse rounded bg-white/[0.07]" />
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy token address"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 text-sm font-semibold hover:bg-white/[0.12]"
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          <span className="hidden font-mono sm:inline">{shortAddr(mint)}</span>
        </button>
      </section>

      {err && <ErrorBox msg={err} />}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <PriceChart mint={mint} accent={accent} />
        </div>
        {/* One trade panel: under the chart on phones, a sticky right column on desktop. */}
        <aside className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <div className="lg:sticky lg:top-20">{token ? <TradePanel token={token} /> : <div className="h-[420px] animate-pulse rounded-3xl bg-white/[0.04]" />}</div>
        </aside>
        <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-2">
          <section aria-label="Token stats" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {token ? (
              <>
                <Stat label="Market cap" value={fmtUsd(token.mcap, true)} />
                <Stat label="Liquidity" value={fmtUsd(token.liquidity, true)} />
                <Stat label="Volume 24h" value={fmtUsd(token.volume24h, true)} />
                <Stat label="Holders" value={fmtNum(token.holders, true)} />
                <Stat label="FDV" value={fmtUsd(token.fdv, true)} />
                <Stat label="Supply" value={fmtNum(token.supply, true)} />
                <Stat label="Mint authority" value={token.mintRevoked == null ? "—" : token.mintRevoked ? "Revoked" : "Active"} />
                <Stat label="Freeze authority" value={token.freezeRevoked == null ? "—" : token.freezeRevoked ? "Revoked" : "Active"} />
              </>
            ) : (
              Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="rounded-2xl bg-white/[0.04] px-3 py-2.5">
                  <span className="block h-3 w-14 animate-pulse rounded bg-white/10" />
                  <span className="mt-2 block h-4 w-20 animate-pulse rounded bg-white/[0.07]" />
                </div>
              ))
            )}
          </section>
          <section className="rounded-3xl border border-white/10 bg-white/[0.02] p-3">
            <div role="tablist" className="mb-2 flex gap-2">
              {(["trades", "holders"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={"min-h-[44px] rounded-full px-5 text-sm font-bold " + (tab === t ? "text-white" : "bg-white/[0.06] text-white/70")}
                  style={tab === t ? { background: accent } : undefined}
                >
                  {t === "trades" ? "Latest trades" : "Top holders"}
                </button>
              ))}
            </div>
            {tab === "trades" ? <Trades mint={mint} symbol={token?.symbol || ""} /> : <Holders mint={mint} />}
          </section>
          <div className="text-xs text-white/40">
            <span className="mr-1">Token address:</span>
            {mint ? <span className="break-all font-mono">{mint}</span> : <AddressSkeleton />}
          </div>
        </div>
      </div>
    </div>
  );
}
