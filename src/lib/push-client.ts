"use client";

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";

/**
 * Public VAPID key: build-time NEXT_PUBLIC_ value when present, otherwise
 * fetched at runtime from GET /api/push/subscribe (server env), so browsers
 * and the Android TWA can subscribe even when the build lacked the key.
 */
let vapidCache: string | null = null;
async function getVapidPublicKey(): Promise<string | null> {
  if (VAPID_PUBLIC) return VAPID_PUBLIC;
  if (vapidCache) return vapidCache;
  try {
    const res = await fetch("/api/push/subscribe", { cache: "no-store" });
    if (!res.ok) return null;
    const j = (await res.json()) as { vapidPublicKey?: string | null };
    vapidCache = j.vapidPublicKey || null;
    return vapidCache;
  } catch {
    return null;
  }
}

// ─── Per-device topic preference (local mirror of server topics) ─────────────

const LAUNCH_PREF_KEY = "solnew_push_launch";

/** Local "New token launches" preference. Default ON. */
export function readLaunchPref(): boolean {
  try {
    return localStorage.getItem(LAUNCH_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeLaunchPref(on: boolean): void {
  try {
    localStorage.setItem(LAUNCH_PREF_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Topics for a fresh subscription, honouring the local launch preference. */
function preferredTopics(): string {
  return readLaunchPref() ? "tx,launch" : "tx";
}
const isNative = () =>
  typeof window !== "undefined" &&
  ((window as unknown as Record<string, unknown>).__SOLNEW_NATIVE__ === true ||
    !!localStorage.getItem("solnew_native"));

// ─── Permission state ───────────────────────────────────────────────────────

export type PushPermission = "default" | "granted" | "denied" | "unsupported";

export function getPushPermission(): PushPermission {
  if (typeof window === "undefined") return "unsupported";
  if (isNative()) return (window as unknown as Record<string, unknown>).__SOLNEW_PUSH_GRANTED__ ? "granted" : "default";
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return "unsupported";
  return Notification.permission as PushPermission;
}

// ─── Subscribe ─────────────────────────────────────────────────────────────

export async function subscribePush(wallet?: string, topics?: string): Promise<boolean> {
  if (typeof window === "undefined") return false;

  // iOS native app: ask Swift to register for APNs via JS bridge
  if (isNative()) {
    return new Promise((resolve) => {
      const handler = (e: MessageEvent) => {
        if (e.data?.type === "apns-token") {
          window.removeEventListener("message", handler);
          registerApnsToken(e.data.token, wallet, topics).then(resolve);
        } else if (e.data?.type === "apns-denied") {
          window.removeEventListener("message", handler);
          resolve(false);
        }
      };
      window.addEventListener("message", handler);
      // Signal the native wrapper to request notification permission
      try {
        (window as unknown as { webkit?: { messageHandlers?: { notifications?: { postMessage: (m: unknown) => void } } } })
          .webkit?.messageHandlers?.notifications?.postMessage({ action: "requestPermission", wallet });
      } catch {
        resolve(false);
      }
      // Timeout if native doesn't respond
      setTimeout(() => { window.removeEventListener("message", handler); resolve(false); }, 10_000);
    });
  }

  // Web Push
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;

  const permission = await Notification.requestPermission();
  if (permission !== "granted") return false;

  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    let sub = existing;
    if (!sub) {
      const key = await getVapidPublicKey();
      if (!key) return false;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key).buffer as ArrayBuffer,
      });
    }

    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "web",
        subscription: sub.toJSON(),
        wallet,
        ...(topics ? { topics } : {}),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function registerApnsToken(token: string, wallet?: string, topics?: string) {
  try {
    localStorage.setItem("solnew_apns_token", token);
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "apns", token, wallet, ...(topics ? { topics } : {}) }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ─── Unsubscribe ────────────────────────────────────────────────────────────

export async function unsubscribePush(): Promise<void> {
  if (typeof window === "undefined") return;
  if (isNative()) return;
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  });
  await sub.unsubscribe();
}

// ─── Heartbeat — pings the server so the re-engagement cron knows you were here today
export async function touchPushSubscription(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    if (isNative()) {
      const token = localStorage.getItem("solnew_apns_token");
      if (token) {
        await fetch("/api/push/touch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: token }),
        });
      }
      return;
    }
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push/touch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
  } catch {
    // silent — heartbeat is best-effort
  }
}

// ─── Local notification (no server needed) ─────────────────────────────────
// Used for tx-confirmed while the user is in the app (background tab / locked screen)

export async function showLocalNotification(title: string, body: string, url = "/") {
  if (typeof window === "undefined") return;
  if (getPushPermission() !== "granted") return;
  if (!("serviceWorker" in navigator)) return;
  try {
    // In-app cue
    const { playSfx } = await import("@/lib/sfx");
    playSfx("notify");
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/icon-32.png",
      tag: "tx-confirmed",
      silent: false,
      data: { url },
    } as NotificationOptions);
  } catch {
    // sw not ready yet — silent fail
  }
}

// ─── Util ───────────────────────────────────────────────────────────────────

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// ─── Settings: "New token launches" toggle ──────────────────────────────────

export type LaunchNotificationState = {
  supported: boolean;
  /** This device has an active push subscription (Web Push) or APNs token (iOS). */
  subscribed: boolean;
  permission: PushPermission;
  /** Whether launch alerts are on for this device. Default ON. */
  launch: boolean;
};

/** The endpoint (Web Push) or APNs token that identifies this device, if any. */
export async function getDevicePushEndpoint(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  try {
    if (isNative()) return localStorage.getItem("solnew_apns_token");
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return null;
    const sub = await reg.pushManager.getSubscription();
    return sub?.endpoint ?? null;
  } catch {
    return null;
  }
}

/** Current state for the settings toggle. Syncs the local mirror from the server. */
export async function getLaunchNotificationState(): Promise<LaunchNotificationState> {
  const permission = getPushPermission();
  if (permission === "unsupported") {
    return { supported: false, subscribed: false, permission, launch: readLaunchPref() };
  }
  const endpoint = await getDevicePushEndpoint();
  if (!endpoint) {
    return { supported: true, subscribed: false, permission, launch: readLaunchPref() };
  }
  try {
    const res = await fetch("/api/push/preferences?endpoint=" + encodeURIComponent(endpoint), {
      cache: "no-store",
    });
    if (res.ok) {
      const j = (await res.json()) as { subscribed?: boolean; launch?: boolean };
      if (j.subscribed) {
        const launch = j.launch !== false;
        writeLaunchPref(launch);
        return { supported: true, subscribed: true, permission, launch };
      }
      // Device has a push subscription the server doesn't know (e.g. DB reset): re-register it.
      return { supported: true, subscribed: false, permission, launch: readLaunchPref() };
    }
  } catch {
    /* offline — fall back to local mirror */
  }
  return { supported: true, subscribed: true, permission, launch: readLaunchPref() };
}

/**
 * Turn "New token launches" on/off for this device.
 * - ON while not subscribed: asks permission and subscribes (Web Push, Android TWA, iOS APNs).
 * - Otherwise: updates topics on the server, preserving other topics such as "tx".
 * The local mirror is written immediately so the UI stays in sync.
 */
export async function setLaunchNotifications(
  on: boolean,
  wallet?: string,
): Promise<{ ok: boolean; state: LaunchNotificationState; reason?: "denied" | "unsupported" | "failed" }> {
  writeLaunchPref(on);
  const permission = getPushPermission();
  if (permission === "unsupported") {
    return { ok: false, state: { supported: false, subscribed: false, permission, launch: on }, reason: "unsupported" };
  }

  let endpoint = await getDevicePushEndpoint();
  if (on && !endpoint) {
    const ok = await subscribePush(wallet, preferredTopics());
    endpoint = await getDevicePushEndpoint();
    if (!ok || !endpoint) {
      const p = getPushPermission();
      return {
        ok: false,
        state: { supported: true, subscribed: false, permission: p, launch: false },
        reason: p === "denied" ? "denied" : "failed",
      };
    }
    // Make sure launch is on for this device even if an older row had it off.
  }

  if (!endpoint) {
    // Turning off while not subscribed: nothing to deliver to; local pref saved.
    return { ok: true, state: { supported: true, subscribed: false, permission, launch: on } };
  }

  try {
    const res = await fetch("/api/push/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint, launch: on }),
    });
    if (res.status === 404) {
      // Server lost the row: re-register with the chosen topics.
      const ok = await subscribePush(wallet, on ? "tx,launch" : "tx");
      if (ok && !on) {
        await fetch("/api/push/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint, launch: false }),
        }).catch(() => undefined);
      }
      return { ok, state: { supported: true, subscribed: ok, permission: getPushPermission(), launch: on }, reason: ok ? undefined : "failed" };
    }
    if (!res.ok) {
      return { ok: false, state: { supported: true, subscribed: true, permission, launch: on }, reason: "failed" };
    }
    const j = (await res.json()) as { launch?: boolean };
    const launch = j.launch ?? on;
    writeLaunchPref(launch);
    return { ok: true, state: { supported: true, subscribed: true, permission: getPushPermission(), launch } };
  } catch {
    return { ok: false, state: { supported: true, subscribed: true, permission, launch: on }, reason: "failed" };
  }
}
