"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import {
  ARRIVAL_VISIBLE_MS,
  PRESENCE_HEARTBEAT_MS,
  collapseCityBursts,
  enqueueArrivals,
  mergeCitySeen,
  pickNewArrivals,
  type ArrivalNotice,
  type PresenceSnapshot,
} from "@/lib/presence";
import {
  claimCrossTabChime,
  installPresenceAudioUnlock,
  isActivePresenceTab,
  isPresenceSoundOn,
  readCitySeen,
  writeCitySeen,
  playArrivalChime,
  setPresenceSoundOn,
  unlockPresenceAudio,
} from "@/lib/presence-sound";
import { VISITOR_STAT_ROWS, formatVisitorCount } from "@/lib/visitor-stats";

const STORAGE_KEY = "solnew:presence-session";
const VISITOR_KEY = "solnew:visitor-id";

/** Persistent anonymous visitor id (localStorage) used for unique-visitor counts. */
function getVisitorId(): string | null {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function getSessionId(): string | null {
  try {
    let id = sessionStorage.getItem(STORAGE_KEY);
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      sessionStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

/**
 * Compact header pill: "● 4" (mobile) / "● 4 online" (sm+).
 * Click → minimal popover of where visitors are. New arrivals show as plain
 * fading text under the pill ("🇦🇺 Melbourne arrived").
 */
export function LivePresence() {
  const [snap, setSnap] = useState<PresenceSnapshot | null>(null);
  const [open, setOpen] = useState(false);
  const [queue, setQueue] = useState<ArrivalNotice[]>([]);
  const [current, setCurrent] = useState<ArrivalNotice | null>(null);
  const [fading, setFading] = useState(false);
  const announced = useRef<Set<string>>(new Set());
  const citySeen = useRef<Record<string, number>>({});
  const ownIds = useRef<Set<string>>(new Set());
  const firstBeat = useRef(true);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // Horizontal shift (px) that keeps the popover inside the viewport on any width.
  const [popShift, setPopShift] = useState(0);
  // Arrival sound: default ON; persisted in localStorage.
  const [soundOn, setSoundOn] = useState(() => (typeof window === "undefined" ? true : isPresenceSoundOn()));

  useEffect(() => {
    return installPresenceAudioUnlock();
  }, []);

  const toggleSound = () => {
    unlockPresenceAudio();
    const next = !soundOn;
    setSoundOn(next);
    setPresenceSoundOn(next);
    if (next) playArrivalChime({ force: true, ignoreCooldown: true });
  };

  const applySnapshot = useCallback((data: PresenceSnapshot) => {
    if (!data || typeof data.count !== "number") return;
    setSnap(data);
    if (data.you) ownIds.current.add(data.you);
    if (firstBeat.current) {
      // Don't announce people who were already arriving when this tab loaded.
      firstBeat.current = false;
      for (const a of data.arrivals ?? []) announced.current.add(a.id);
      return;
    }
    const fresh = pickNewArrivals(data.arrivals, announced.current, ownIds.current);
    if (fresh.length) {
      // Collapse bursts (e.g. repeated same-city bot sessions) across all tabs of this browser.
      const byId = new Map((data.arrivals ?? []).map((a) => [a.id, a] as const));
      const seen = mergeCitySeen(readCitySeen(), citySeen.current);
      const kept = collapseCityBursts(
        fresh.map((n) => ({ ...n, ...(byId.get(n.id) ?? {}) })),
        seen,
        Date.now(),
      );
      citySeen.current = seen;
      writeCitySeen(seen);
      if (kept.length) setQueue((q) => enqueueArrivals(q, kept.map(({ id, text }) => ({ id, text }))));
    }
    // Keep the announced set bounded.
    if (announced.current.size > 500) announced.current = new Set([...announced.current].slice(-200));
  }, []);

  const beat = useCallback(async () => {
    const sessionId = getSessionId();
    if (!sessionId) return;
    try {
      const res = await fetch("/api/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, visitorId: getVisitorId() ?? undefined }),
        cache: "no-store",
        keepalive: true,
      });
      if (!res.ok) return;
      applySnapshot((await res.json()) as PresenceSnapshot);
    } catch {
      /* silent — never break the header */
    }
  }, [applySnapshot]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      timer = setInterval(() => {
        if (document.visibilityState === "visible") void beat();
      }, PRESENCE_HEARTBEAT_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    void beat();
    start();

    const onVis = () => {
      if (document.visibilityState === "visible") {
        void beat();
        start();
      } else {
        stop();
      }
    };
    const onHide = () => {
      const sessionId = getSessionId();
      if (!sessionId) return;
      try {
        const blob = new Blob([JSON.stringify({ sessionId, leave: true })], {
          type: "application/json",
        });
        if (!navigator.sendBeacon?.("/api/presence", blob)) {
          void fetch("/api/presence", {
            method: "POST",
            body: JSON.stringify({ sessionId, leave: true }),
            headers: { "Content-Type": "application/json" },
            keepalive: true,
          }).catch(() => {});
        }
      } catch {
        /* silent */
      }
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) void beat();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
    };
  }, [beat]);

  // Play the arrival queue one notice at a time.
  useEffect(() => {
    if (current || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    setCurrent(next ?? null);
    setFading(false);
    // Sound: only the visible + focused tab, and at most one tab per browser per cooldown.
    if (next && isActivePresenceTab() && isPresenceSoundOn() && claimCrossTabChime()) playArrivalChime();
  }, [current, queue]);

  useEffect(() => {
    if (!current) return;
    const t1 = setTimeout(() => setFading(true), ARRIVAL_VISIBLE_MS - 600);
    const t2 = setTimeout(() => setCurrent(null), ARRIVAL_VISIBLE_MS);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [current]);

  // Close popover on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setPopShift(0);
      return;
    }
    const clamp = () => {
      const wrap = wrapRef.current;
      const pop = popRef.current;
      if (!wrap || !pop) return;
      const margin = 12;
      const wrapRect = wrap.getBoundingClientRect();
      const width = pop.offsetWidth;
      // Default anchor: right edge of popover = right edge of pill.
      let left = wrapRect.right - width + popShift;
      const maxLeft = window.innerWidth - margin - width;
      if (left < margin) left = margin;
      if (left > maxLeft) left = Math.max(margin, maxLeft);
      const next = Math.round(left - (wrapRect.right - width));
      if (next !== popShift) setPopShift(next);
    };
    clamp();
    window.addEventListener("resize", clamp);
    window.addEventListener("scroll", clamp, true);
    return () => {
      window.removeEventListener("resize", clamp);
      window.removeEventListener("scroll", clamp, true);
    };
  }, [open, popShift, snap]);

  const count = snap?.count ?? null;
  const label = count === null ? "People on sol.new now" : `${count} on sol.new now`;

  return (
    <div ref={wrapRef} className="relative shrink-0" data-live-presence="">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={label}
        title={label}
        className="cursor-pointer shrink-0 inline-flex items-center gap-1 min-h-[28px] rounded-md border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] px-1.5 py-1 text-[11px] font-medium text-gray-600 dark:text-white/60 hover:border-green-500/30 transition-colors whitespace-nowrap tabular-nums"
      >
        <span className="relative flex h-1.5 w-1.5" aria-hidden>
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-60" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-green-500" />
        </span>
        <span>{count === null ? "–" : count}</span>
        <span className="hidden sm:inline">online</span>
      </button>

      {/* Plain fading arrival text — no card, no box. */}
      {current && !open && (
        <span
          key={current.id}
          role="status"
          aria-live="polite"
          className={`pointer-events-none absolute right-0 top-full mt-1 z-[90] whitespace-nowrap text-[11px] text-gray-600 dark:text-white/60 transition-opacity duration-500 ${
            fading ? "opacity-0" : "opacity-100"
          }`}
          style={{ animation: "solnew-arrival-in 400ms ease-out" }}
        >
          {current.text}
        </span>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Who is on sol.new now"
          ref={popRef}
          style={{ transform: popShift ? "translateX(" + popShift + "px)" : undefined }}
          className="absolute right-0 top-full mt-2 z-[95] w-[min(240px,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-black shadow-xl p-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="font-semibold text-gray-900 dark:text-white">{label}</div>
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={soundOn}
              aria-label={soundOn ? "Mute arrival sound" : "Unmute arrival sound"}
              title={soundOn ? "Arrival sound on" : "Arrival sound off"}
              data-testid="presence-sound-toggle"
              className="cursor-pointer inline-flex h-6 w-6 items-center justify-center rounded-md text-gray-500 dark:text-white/50 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              {soundOn ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />}
            </button>
          </div>
          {snap?.visitors && (
            <dl
              data-testid="visitor-stats"
              className="mb-2 flex flex-col gap-1 border-b border-black/10 dark:border-white/10 pb-2"
            >
              {VISITOR_STAT_ROWS.map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <dt className={key === "current" ? "font-medium text-gray-900 dark:text-white" : "text-gray-600 dark:text-white/60"}>
                    {label}
                  </dt>
                  <dd className="tabular-nums text-gray-900 dark:text-white">
                    {formatVisitorCount(snap.visitors![key])}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {snap && snap.locations.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {snap.locations.map((l) => (
                <li
                  key={`${l.country}|${l.city}`}
                  className="flex items-center justify-between gap-3 text-gray-700 dark:text-white/70"
                >
                  <span className="truncate">{l.label}</span>
                  <span className="tabular-nums text-gray-500 dark:text-white/40">{l.count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-gray-500 dark:text-white/40">No location data yet</div>
          )}
        </div>
      )}
      <style>{`@keyframes solnew-arrival-in{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:translateY(0)}}`}</style>
    </div>
  );
}
