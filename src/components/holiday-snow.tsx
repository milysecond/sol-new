"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { Snowflake, X } from "lucide-react";
import { isHolidaySeason } from "@/lib/holiday-season";

const SNOW_KEY = "solnew:holiday-snow";
const PILL_KEY = "solnew:holiday-pill-dismissed";

type Flake = { x: number; y: number; r: number; speed: number; drift: number; phase: number; alpha: number };

// Tiny external store for the user's holiday preferences (localStorage-backed).
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribePrefs = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
// Re-check the season hourly so everything turns off by itself after 3 Jan 2027.
const subscribeSeason = (l: () => void) => {
  const id = window.setInterval(l, 60 * 60 * 1000);
  return () => window.clearInterval(id);
};
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage blocked */
  }
  emit();
};
const prefersReducedMotion = () => {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};
const readSnowOn = () => {
  const saved = read(SNOW_KEY);
  if (saved === "off") return false;
  if (saved === "on") return true;
  return !prefersReducedMotion();
};
const readPillVisible = () => read(PILL_KEY) !== "1";

/**
 * Seasonal "Happy Holidays" touch: gentle falling snow + a small pill to
 * pause/resume the snow or dismiss the strip. Only renders inside the holiday
 * window (see src/lib/holiday-season.ts) and disappears automatically after
 * 3 Jan 2027 AEDT. The greeting is a slim in-flow strip at the very top of the
 * page so it never covers the mobile bottom nav, prompts or CTA buttons.
 * Server snapshot is inactive, so there is no hydration mismatch.
 */
export function HolidaySnow() {
  const active = useSyncExternalStore(subscribeSeason, isHolidaySeason, () => false);
  const snowOn = useSyncExternalStore(subscribePrefs, readSnowOn, () => true);
  const pillVisible = useSyncExternalStore(subscribePrefs, readPillVisible, () => true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const animate = active && snowOn;

  useEffect(() => {
    if (!animate) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const count = w < 640 ? 22 : 40;
    const flakes: Flake[] = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1 + Math.random() * 2.2,
      speed: 0.25 + Math.random() * 0.55,
      drift: 0.2 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.45 + Math.random() * 0.45,
    }));

    let raf = 0;
    let last = performance.now();
    let running = true;

    const frame = (now: number) => {
      if (!running) return;
      const dt = Math.min(48, now - last) / 16.67;
      last = now;
      const dark = document.documentElement.classList.contains("dark");
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.speed * dt;
        f.phase += 0.012 * dt;
        const x = f.x + Math.sin(f.phase) * f.drift * 12;
        if (f.y - f.r > h) {
          f.y = -f.r - Math.random() * 20;
          f.x = Math.random() * w;
        }
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = dark
          ? `rgba(255,255,255,${(f.alpha * 0.8).toFixed(3)})`
          : `rgba(124,110,215,${(f.alpha * 0.55).toFixed(3)})`;
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };

    const onVis = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVis);
    raf = requestAnimationFrame(frame);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [animate]);

  if (!active) return null;

  return (
    <>
      {animate && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[20] h-full w-full"
        />
      )}
      {pillVisible && (
        <div
          role="status"
          aria-label="Happy Holidays from sol.new"
          className="relative z-[46] flex items-center justify-center gap-1 border-b border-violet-500/20 bg-violet-500/[0.07] dark:bg-violet-500/[0.10] px-3 py-1 text-[12px] font-medium text-zinc-800 dark:text-white/85"
        >
          <span aria-hidden="true" className="text-violet-600 dark:text-violet-300">❄</span>
          <span className="whitespace-nowrap">Happy Holidays</span>
          <span aria-hidden="true" className="text-violet-600 dark:text-violet-300">❄</span>
          <button
            type="button"
            onClick={() => write(SNOW_KEY, snowOn ? "off" : "on")}
            aria-pressed={snowOn}
            aria-label={snowOn ? "Pause snowfall" : "Resume snowfall"}
            title={snowOn ? "Pause snow" : "Turn on snow"}
            className={`ml-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-violet-500/15 ${
              snowOn ? "text-violet-600 dark:text-violet-300" : "text-zinc-400 dark:text-white/40"
            }`}
          >
            <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => write(PILL_KEY, "1")}
            aria-label="Dismiss holiday message"
            className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-zinc-500 dark:text-white/50 transition-colors hover:bg-zinc-900/10 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
