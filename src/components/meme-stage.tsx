"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TextBox } from "@/lib/memes/types";

type Mode = "move" | "resize";

type Props = {
  blankUrl: string;
  boxes: TextBox[];
  texts: string[];
  activeIndex: number;
  onActiveChange: (i: number) => void;
  onBoxesChange: (boxes: TextBox[]) => void;
  /**
   * Horizontal swipe on empty stage → next/prev template.
   * Default off on touch to avoid fighting box drag + browser back/forward.
   * Pass only when you explicitly want swipe nav (desktop).
   */
  onSwipe?: (dir: -1 | 1) => void;
  /** When false, never fire onSwipe (buttons/keys still work outside). Default true if onSwipe set. */
  swipeEnabled?: boolean;
};

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/** Estimate font px to match canvas export (Impact fit). */
function estimateFontPx(
  text: string,
  boxWpx: number,
  boxHpx: number,
  fontScale: number,
): number {
  const t = text.trim();
  if (!t) return Math.max(14, boxHpx * 0.28 * fontScale);
  let size = Math.min(boxHpx * 0.55, boxWpx * 0.22, 120) * fontScale;
  const min = 12;
  const avgChar = 0.55;
  while (size > min) {
    const maxChars = Math.max(4, Math.floor((boxWpx * 0.94) / (size * avgChar)));
    const words = t.split(/\s+/);
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length <= maxChars) cur = next;
      else {
        if (cur) lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    const nl = t.split("\n").length - 1;
    const lineCount = Math.max(lines.length, nl + 1);
    const totalH = lineCount * size * 1.12;
    if (totalH <= boxHpx * 0.94) return size;
    size -= 1;
  }
  return min;
}

export function MemeStage({
  blankUrl,
  boxes,
  texts,
  activeIndex,
  onActiveChange,
  onBoxesChange,
  onSwipe,
  swipeEnabled = true,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    mode: Mode;
    index: number;
    startX: number;
    startY: number;
    orig: TextBox;
    pointerId: number;
  } | null>(null);
  const swipe = useRef<{
    x: number;
    y: number;
    active: boolean;
    moved: boolean;
  } | null>(null);
  const [ready, setReady] = useState(false);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  /** coarse pointer = finger/stylus — never template-swipe on empty stage */
  const [isCoarse, setIsCoarse] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(pointer: coarse)");
    const apply = () => setIsCoarse(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  const allowSwipe = Boolean(onSwipe) && swipeEnabled && !isCoarse;

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setStageSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    setStageSize({ w: r.width, h: r.height });
    return () => ro.disconnect();
  }, [blankUrl, ready]);

  // Lock body overscroll while dragging so iOS/Android don't BF-cache swipe
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) {
        // mark swipe as moved so tiny taps don't navigate
        if (swipe.current?.active) {
          const dx = e.clientX - swipe.current.x;
          const dy = e.clientY - swipe.current.y;
          if (Math.abs(dx) + Math.abs(dy) > 8) swipe.current.moved = true;
        }
        return;
      }
      // prevent scroll / browser gesture while moving boxes
      e.preventDefault();
      const el = stageRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = (e.clientX - d.startX) / r.width;
      const dy = (e.clientY - d.startY) / r.height;
      const o = d.orig;
      const next = [...boxes];
      if (d.mode === "move") {
        next[d.index] = {
          ...o,
          x: clamp(o.x + dx, 0, 1 - o.w),
          y: clamp(o.y + dy, 0, 1 - o.h),
        };
      } else {
        next[d.index] = {
          ...o,
          w: clamp(o.w + dx, 0.12, 1 - o.x),
          h: clamp(o.h + dy, 0.08, 1 - o.y),
        };
      }
      onBoxesChange(next);
    };

    const onUp = (e: PointerEvent) => {
      if (drag.current) {
        drag.current = null;
        document.body.style.touchAction = "";
        document.body.style.overscrollBehaviorX = "";
        return;
      }
      const s = swipe.current;
      swipe.current = null;
      if (!s?.active || !s.moved || !allowSwipe || !onSwipe) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      // stricter: long horizontal swipe only
      if (Math.abs(dx) < 96) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.8) return;
      onSwipe(dx < 0 ? 1 : -1);
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.touchAction = "";
      document.body.style.overscrollBehaviorX = "";
    };
  }, [boxes, onBoxesChange, onSwipe, allowSwipe]);

  const startDrag = (
    e: React.PointerEvent,
    index: number,
    mode: Mode,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    swipe.current = null;
    onActiveChange(index);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    // hard-block browser horizontal overscroll while editing boxes
    document.body.style.setProperty("touch-action", "none");
    document.body.style.setProperty("overscroll-behavior-x", "none");
    drag.current = {
      mode,
      index,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...boxes[index] },
      pointerId: e.pointerId,
    };
  };

  return (
    <div
      ref={stageRef}
      className="meme-stage relative w-full select-none overflow-hidden rounded-xl border border-black/10 bg-black dark:border-white/10"
      style={{
        // none = no browser pan/back-forward from stage; boxes use touch-none too
        touchAction: "none",
        overscrollBehavior: "none",
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // only start swipe on empty stage background
        if (!allowSwipe) {
          onActiveChange(-1);
          return;
        }
        onActiveChange(-1);
        swipe.current = {
          x: e.clientX,
          y: e.clientY,
          active: true,
          moved: false,
        };
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={blankUrl}
        alt="Meme blank"
        draggable={false}
        onLoad={() => setReady(true)}
        className="meme-stage-img pointer-events-none block w-full"
      />
      {ready &&
        boxes.map((box, i) => {
          const active = i === activeIndex;
          const text = (texts[i] || "").trim().toUpperCase();
          const boxW = box.w * stageSize.w;
          const boxH = box.h * stageSize.h;
          const fontPx = estimateFontPx(
            text || "Drag",
            boxW,
            boxH,
            box.fontScale ?? 1,
          );
          const plain = box.style === "plain";
          return (
            <div
              key={box.id}
              role="button"
              tabIndex={0}
              onPointerDown={(e) => startDrag(e, i, "move")}
              className={`absolute touch-none ${
                active
                  ? "z-20 ring-2 ring-violet-500"
                  : "z-10 ring-1 ring-white/40 hover:ring-violet-400/70"
              }`}
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
                cursor: "move",
                touchAction: "none",
              }}
            >
              <div
                className={`flex h-full w-full items-center justify-center overflow-hidden px-[3%] text-center uppercase leading-[1.12] ${
                  plain ? "font-black text-neutral-900" : "font-black text-white"
                }`}
                style={{
                  fontSize: `${fontPx}px`,
                  textShadow: plain
                    ? "none"
                    : "0 0 2px #000, 0 0 3px #000, 2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 0 2px 0 #000, 0 -2px 0 #000, 2px 0 0 #000, -2px 0 0 #000",
                  fontFamily:
                    'Impact, Haettenschweiler, "Arial Black", system-ui, sans-serif',
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  alignItems: "center",
                  justifyContent:
                    box.align === "left"
                      ? "flex-start"
                      : box.align === "right"
                        ? "flex-end"
                        : "center",
                  textAlign: box.align || "center",
                }}
              >
                {text || (
                  <span
                    className="normal-case tracking-wide text-white/35"
                    style={{ fontSize: Math.max(11, fontPx * 0.55) }}
                  >
                    Drag · resize
                  </span>
                )}
              </div>
              <div
                onPointerDown={(e) => startDrag(e, i, "resize")}
                className="absolute bottom-0 right-0 h-5 w-5 translate-x-1/3 translate-y-1/3 rounded-sm bg-violet-500 ring-1 ring-white/70 shadow"
                style={{ cursor: "nwse-resize", touchAction: "none" }}
                aria-label="Resize caption"
              />
            </div>
          );
        })}
    </div>
  );
}
