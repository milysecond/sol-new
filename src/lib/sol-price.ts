"use client";

import { useEffect, useState } from "react";

/** Wrapped SOL mint — the id Jupiter price/v3 uses for SOL. */
export const SOL_PRICE_MINT = "So11111111111111111111111111111111111111112";

const TTL_MS = 60_000;
const RETRY_MS = 15_000;
const STORE_KEY = "sol.new.solUsd";

let cached: { price: number; at: number } | null = null;
let inflight: Promise<number | null> | null = null;
let lastFailAt = 0;
const listeners = new Set<(p: number | null) => void>();

function readStored(): { price: number; at: number } | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as { price?: unknown; at?: unknown };
    if (typeof j.price === "number" && j.price > 0 && typeof j.at === "number") {
      return { price: j.price, at: j.at };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function current(): number | null {
  if (!cached && typeof window !== "undefined") cached = readStored();
  return cached?.price ?? null;
}

/** Shared, cached SOL/USD price (Jupiter price/v3 via /api/prices). One request per TTL across the app. */
export function fetchSolPrice(): Promise<number | null> {
  const now = Date.now();
  if (!cached && typeof window !== "undefined") cached = readStored();
  if (cached && now - cached.at < TTL_MS) return Promise.resolve(cached.price);
  if (inflight) return inflight;
  if (now - lastFailAt < RETRY_MS) return Promise.resolve(cached?.price ?? null);
  inflight = (async () => {
    try {
      const r = await fetch(`/api/prices?ids=${SOL_PRICE_MINT}`, { cache: "no-store" });
      if (!r.ok) throw new Error("price");
      const j = (await r.json()) as { prices?: Record<string, unknown> };
      const p = j.prices?.[SOL_PRICE_MINT];
      if (typeof p !== "number" || !Number.isFinite(p) || p <= 0) throw new Error("price");
      cached = { price: p, at: Date.now() };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(cached));
      } catch {
        /* ignore */
      }
      listeners.forEach((l) => l(p));
      return p;
    } catch {
      lastFailAt = Date.now();
      return cached?.price ?? null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Live SOL/USD price; null until the first price is known. Shared across all components. */
export function useSolPrice(): number | null {
  const [price, setPrice] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const update = (p: number | null) => {
      if (alive && p != null) setPrice(p);
    };
    listeners.add(update);
    update(current());
    void fetchSolPrice().then(update);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void fetchSolPrice().then(update);
    }, TTL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") void fetchSolPrice().then(update);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      listeners.delete(update);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return price;
}

/** USD value of a SOL amount, formatted: 2 decimals, "<$0.01" for tiny non-zero, "$—" when unknown. */
export function formatSolUsd(
  sol: number | null | undefined,
  price: number | null | undefined,
  hide = false,
): string {
  if (hide) return "$••••";
  if (sol == null || !Number.isFinite(sol) || price == null || !Number.isFinite(price) || price <= 0) {
    return "$—";
  }
  const usd = sol * price;
  if (usd === 0) return "$0.00";
  const abs = Math.abs(usd);
  if (abs < 0.01) return usd < 0 ? ">-$0.01" : "<$0.01";
  return `${usd < 0 ? "-" : "$"}${abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
