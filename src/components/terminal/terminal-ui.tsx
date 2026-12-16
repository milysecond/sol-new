"use client";

import { useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { fmtPct } from "@/lib/vibed-terminal";

export function TokenLogo({ src, symbol, size = 40 }: { src?: string | null; symbol: string; size?: number }) {
  const [bad, setBad] = useState(false);
  const style = { width: size, height: size };
  if (!src || bad || !/^https:\/\//.test(src))
    return (
      <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-bold text-white/70">
        {symbol?.[0]?.toUpperCase() || "?"}
      </span>
    );
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" style={style} loading="lazy" onError={() => setBad(true)} className="shrink-0 rounded-full bg-white/10 object-cover" />;
}

export function ChangePill({ value }: { value?: number | null }) {
  const up = (value ?? 0) >= 0;
  return (
    <span className={"text-sm font-semibold tabular-nums " + (value == null ? "text-white/40" : up ? "text-emerald-400" : "text-red-400")}>
      {fmtPct(value)}
    </span>
  );
}

export function ErrorBox({ msg, onRetry }: { msg: string | null; onRetry?: () => void }) {
  if (!msg) return null;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-200">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" />
      <span className="flex-1">{msg}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-white/10 px-3 font-semibold text-white hover:bg-white/20">
          <RefreshCw size={14} /> Retry
        </button>
      )}
    </div>
  );
}
