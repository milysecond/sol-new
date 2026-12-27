"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Rocket } from "lucide-react";
import { useWallet } from "@/lib/wallet-context";
import { toast } from "@/lib/toast";
import {
  getLaunchNotificationState,
  setLaunchNotifications,
  type LaunchNotificationState,
} from "@/lib/push-client";

/**
 * Settings → Notifications. Per-device "New token launches" toggle
 * (Web Push in browsers / Android TWA, APNs in the iOS wrapper). Default ON.
 */
export function NotificationSettings() {
  const { publicKey } = useWallet();
  const [state, setState] = useState<LaunchNotificationState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getLaunchNotificationState()
      .then((s) => {
        if (alive) setState(s);
      })
      .catch(() => {
        if (alive) setState({ supported: false, subscribed: false, permission: "unsupported", launch: true });
      });
    return () => {
      alive = false;
    };
  }, []);

  // ON only when this device can actually receive launch alerts, or when it
  // isn't subscribed yet but the preference is ON (default) — tapping it then
  // asks for permission and subscribes.
  const shown = !!state && state.supported && state.subscribed && state.launch;

  const toggle = useCallback(async () => {
    if (!state || busy) return;
    const next = !shown;
    setBusy(true);
    // Optimistic: keep the UI in sync immediately.
    setState({ ...state, launch: next });
    try {
      const res = await setLaunchNotifications(next, publicKey ?? undefined);
      setState(res.state);
      if (res.ok) {
        toast.success(next ? "New token launch alerts on" : "New token launch alerts off");
      } else if (res.reason === "denied") {
        toast.error("Notifications are blocked for sol.new — allow them in your device or browser settings");
      } else if (res.reason === "unsupported") {
        toast.error("Push notifications aren't supported on this device");
      } else {
        toast.error("Couldn't turn on notifications on this device — try again");
      }
    } finally {
      setBusy(false);
    }
  }, [state, busy, shown, publicKey]);

  const hint = !state
    ? "Loading…"
    : !state.supported
      ? "Push notifications aren't supported in this browser."
      : state.permission === "denied"
        ? "Notifications are blocked for sol.new. Allow them in your device or browser settings to get alerts."
        : !state.subscribed
          ? "Notifications aren't enabled on this device yet. Turn this on to allow them."
          : "Get a push notification on this device whenever a new token launches on sol.new.";

  return (
    <section className="rounded-2xl border border-black/10 dark:border-white/10 p-4 space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 flex items-center gap-1.5">
        <Bell className="w-3.5 h-3.5" /> Notifications
      </p>
      <div className="w-full flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Rocket className="w-4 h-4 text-[#8D54FF]" />
          New token launches
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={shown}
          aria-label="New token launches"
          disabled={!state || busy || !state.supported}
          onClick={() => void toggle()}
          className={
            "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8D54FF]/60 " +
            (shown ? "bg-[#8D54FF] hover:bg-[#7C3FF0]" : "bg-black/15 dark:bg-white/15")
          }
        >
          <span
            className={
              "inline-block h-5 w-5 rounded-full bg-white shadow transition-transform " +
              (shown ? "translate-x-[22px]" : "translate-x-0.5")
            }
          />
        </button>
      </div>
      <p className="text-[11px] text-gray-500 leading-relaxed">{hint}</p>
    </section>
  );
}
