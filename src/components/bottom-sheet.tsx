"use client";

import { useEffect, useRef, useState } from "react";

// Shared modal shell: bottom sheet on mobile, centered dialog on desktop.
// Enter/exit use interruptible CSS transitions (not keyframes) so rapid
// open/close retargets from the current position, and drag-to-dismiss
// projects release velocity so a quick flick dismisses like a native sheet.
export function BottomSheet({
  open,
  onClose,
  children,
  className = "",
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; y: number; lastY: number; lastT: number; vy: number } | null>(null);

  useEffect(() => {
    if (open) {
      setMounted(true);
      // Double rAF: let the closed state paint first so the enter transition runs.
      requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    } else {
      setShown(false);
    }
  }, [open]);

  const onTransitionEnd = (e: React.TransitionEvent) => {
    if (!open && e.target === sheetRef.current && (e.propertyName === "transform" || e.propertyName === "opacity")) {
      setMounted(false);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const y = e.touches[0].clientY;
    drag.current = { startY: y, y: 0, lastY: y, lastT: e.timeStamp, vy: 0 };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const d = drag.current;
    if (!d || !sheetRef.current) return;
    const y = e.touches[0].clientY;
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) d.vy = (y - d.lastY) / dt;
    d.lastY = y;
    d.lastT = e.timeStamp;
    d.y = Math.max(0, y - d.startY);
    sheetRef.current.style.transform = `translateY(${d.y}px)`;
    sheetRef.current.style.transition = "none";
  };

  const handleTouchEnd = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !sheetRef.current) return;
    // Project momentum forward: a fast flick dismisses even from a short
    // drag, a slow drag needs real distance.
    const projected = d.y + d.vy * 160;
    sheetRef.current.style.transform = "";
    sheetRef.current.style.transition = "";
    if (projected > 120) onClose();
  };

  if (!mounted) return null;

  return (
    <>
      <div
        className={`fixed inset-x-0 top-0 z-[110] h-dvh max-h-dvh bg-black/50 backdrop-blur-sm transition-opacity duration-200 ease-out ${
          shown ? "opacity-100" : "opacity-0"
        }`}
        onClick={onClose}
      />
      <div
        className="fixed z-[110] inset-x-0 top-0 h-dvh max-h-dvh flex flex-col justify-end sm:items-center sm:justify-center"
        onClick={onClose}
      >
        <div
          ref={sheetRef}
          onClick={(e) => e.stopPropagation()}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTransitionEnd={onTransitionEnd}
          className={`bg-white dark:bg-gray-900 rounded-t-3xl sm:rounded-2xl w-full sm:max-w-sm shadow-2xl max-h-[min(85dvh,100%)] flex flex-col overflow-hidden pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] transition-[transform,opacity] duration-300 sm:duration-200 [transition-timing-function:cubic-bezier(0.32,0.72,0,1)] ${
            shown
              ? "translate-y-0 sm:scale-100 opacity-100"
              : "translate-y-full sm:translate-y-0 sm:scale-[0.97] sm:opacity-0"
          } ${className}`}
        >
          <div className="w-12 h-1.5 rounded-full bg-gray-200 dark:bg-gray-700 sm:hidden mx-auto mt-3 -mb-2 shrink-0" />
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {children}
          </div>
        </div>
      </div>
    </>
  );
}
