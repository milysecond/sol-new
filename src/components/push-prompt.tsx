"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { getPushPermission, subscribePush, touchPushSubscription } from "@/lib/push-client";

const DISMISS_KEY = "sol.new.push-dismissed";

export function PushPrompt({ wallet }: { wallet?: string }) {
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const pathname = usePathname();
  // /create, /manage, /pool and /strangers have action buttons above the mobile nav; the prompt would cover them.
  // /claim-fees, /curve and claim.sol.new (path "/") also have lists and action buttons the prompt would cover.
  const onClaimHost = typeof window !== "undefined" && window.location.hostname.startsWith("claim.");
  const hiddenHere =
    /^\/(create|curve|claim-fees|manage|pool|strangers)(\/|$)/.test(pathname || "") ||
    (onClaimHost && (pathname === "/" || pathname === ""));

  useEffect(() => {
    const p = getPushPermission();
    if (p === "granted") {
      // Heartbeat — tells the re-engagement cron we were active today
      touchPushSubscription();
      return;
    }
    if (p === "unsupported" || p === "denied") return;
    if (localStorage.getItem(DISMISS_KEY)) return;
    // Show after a short delay so it doesn't compete with page load
    const t = setTimeout(() => setShow(true), 3000);
    return () => clearTimeout(t);
  }, []);

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setShow(false);
  };

  const enable = async () => {
    setLoading(true);
    const ok = await subscribePush(wallet);
    setLoading(false);
    if (ok) setShow(false);
  };


  // Never render an inline toggle here: this component is mounted globally at the
  // end of <body>, so an inline button would show as a stray strip below the footer.
  // Notification controls live in the navbar account menu.
  if (!show || hiddenHere) return null;

  // On mobile the old fixed bottom placement covered page content (e.g. the /get QR code),
  // so render inside the sticky navbar's slot, which pushes content down instead.
  const mobileSlot =
    typeof document !== "undefined" ? document.getElementById("sol-new-push-slot") : null;


  const card = (
    <div className="rounded-2xl bg-white dark:bg-black border border-purple-400/30 shadow-xl px-4 py-3 flex items-center gap-3">
      <div className="w-10 h-10 rounded-lg bg-purple-500/20 flex items-center justify-center shrink-0">
        <Bell className="w-5 h-5 text-purple-400" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-gray-900 dark:text-white">Stay in the loop</div>
        <div className="text-[11px] text-gray-500 dark:text-white/50 mt-0.5 leading-snug">
          Get notified when your transactions confirm and new launches go live.
        </div>
      </div>
      <button
        type="button"
        onClick={enable}
        disabled={loading}
        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-500 hover:bg-purple-400 text-white text-xs font-semibold transition cursor-pointer shrink-0 disabled:opacity-60"
      >
        {loading ? "…" : "Enable"}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="p-1 rounded-md text-gray-400 dark:text-white/40 hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  const floating = (
    <div
      className={`${
        mobileSlot ? "hidden sm:block " : ""
      }fixed left-3 right-3 bottom-24 sm:left-auto sm:right-6 sm:bottom-6 sm:max-w-sm z-[80]`}
    >
      {card}
    </div>
  );

  if (mobileSlot) {
    return (
      <>
        {createPortal(
      <div className="sm:hidden px-3 pt-2 pb-2 bg-white/95 dark:bg-black/95 backdrop-blur-md border-b border-black/10 dark:border-white/10">
        {card}
      </div>,
        mobileSlot,
        )}
        {floating}
      </>
    );
  }

  // Pages without the site navbar keep the original floating placement.
  return floating;
}
