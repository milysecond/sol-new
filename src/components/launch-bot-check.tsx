"use client";

/**
 * Bot check for token launches (Curve, Flat, Fair, pump.fun / Bags, and
 * browser-built Meteora / Genesis launches that need a vanity mint signature).
 *
 * Renders a Cloudflare Turnstile widget (invisible unless interaction is
 * needed). getBotCheck() returns the fields to add to the launch request.
 * There is no proof-of-work fallback: if the widget cannot load or produce a
 * token (for example inside an older iOS app build), getBotCheck() throws a
 * message asking the user to open sol.new in a browser.
 */
import { useCallback, useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export type LaunchBotAction = "curve_launch" | "flat_launch" | "fair_launch" | "pump_launch" | "vanity_launch";

export type BotCheckFields = { turnstileToken?: string };

type ChallengeResponse = {
  ok?: boolean;
  enabled?: boolean;
  siteKey?: string | null;
};

export const BOT_CHECK_BROWSER_MESSAGE =
  "The bot check couldn't run here. Open sol.new in your browser (Safari or Chrome) to launch.";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("Turnstile failed to load"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function useLaunchBotCheck(action: LaunchBotAction, active = true) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | null>(null);
  const tokenRef = useRef<string>("");
  const waiters = useRef<Array<(t: string) => void>>([]);
  const [failed, setFailed] = useState(false);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [checkedConfig, setCheckedConfig] = useState(false);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    fetch("/api/curve/bot-challenge", { cache: "no-store" })
      .then((r) => r.json() as Promise<ChallengeResponse>)
      .then((d) => {
        if (!alive) return;
        setSiteKey(d.enabled && d.siteKey ? d.siteKey : null);
        setCheckedConfig(true);
      })
      .catch(() => {
        if (alive) setCheckedConfig(true);
      });
    return () => {
      alive = false;
    };
  }, [active]);

  const deliver = (t: string) => {
    tokenRef.current = t;
    const ws = waiters.current;
    waiters.current = [];
    ws.forEach((w) => w(t));
  };

  useEffect(() => {
    if (!active || !siteKey) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled && !tokenRef.current && widgetId.current === null) setFailed(true);
    }, 12_000);
    loadTurnstile()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile || widgetId.current !== null) return;
        const sitekey = containerRef.current.dataset.sitekey;
        if (!sitekey) return;
        widgetId.current = window.turnstile.render(containerRef.current, {
          sitekey,
          action,
          appearance: "interaction-only",
          callback: (t: string) => deliver(t),
          "expired-callback": () => {
            tokenRef.current = "";
          },
          "error-callback": () => {
            setFailed(true);
            deliver("");
          },
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (widgetId.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(widgetId.current);
        } catch {
          /* already gone */
        }
        widgetId.current = null;
      }
    };
  }, [active, siteKey, action]);

  const reset = useCallback(() => {
    tokenRef.current = "";
    if (widgetId.current !== null && window.turnstile) {
      try {
        window.turnstile.reset(widgetId.current);
      } catch {
        /* ignore */
      }
    }
  }, []);

  const waitForToken = (ms: number) =>
    new Promise<string>((resolve) => {
      if (tokenRef.current) return resolve(tokenRef.current);
      const t = setTimeout(() => resolve(tokenRef.current), ms);
      waiters.current.push((tok) => {
        clearTimeout(t);
        resolve(tok);
      });
    });

  /**
   * Fields for the launch request. Empty object only when the bot check is
   * disabled server-side. Throws BOT_CHECK_BROWSER_MESSAGE when no token.
   */
  const getBotCheck = useCallback(async (): Promise<BotCheckFields> => {
    if (!active) return {};
    if (checkedConfig && !siteKey) return {};
    if (!siteKey) {
      // Config not loaded yet: re-check once.
      try {
        const d = (await fetch("/api/curve/bot-challenge", { cache: "no-store" }).then((r) => r.json())) as ChallengeResponse;
        if (!d.enabled) return {};
      } catch {
        /* fall through and try for a token */
      }
    }
    if (!failed) {
      const t = await waitForToken(15_000);
      if (t) return { turnstileToken: t };
    }
    throw new Error(BOT_CHECK_BROWSER_MESSAGE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, failed, siteKey, checkedConfig]);

  return { containerRef, getBotCheck, reset, failed, siteKey };
}

export function LaunchBotCheckBox({
  containerRef,
  siteKey,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  siteKey: string;
}) {
  return <div ref={containerRef} data-sitekey={siteKey} className="flex justify-center" data-testid="launch-bot-check" />;
}

/**
 * Headless Turnstile for flows that cannot easily host the hook (vanity mint
 * signing inside browser-built launches). Uses an offscreen container.
 */
export async function getLaunchTurnstileToken(action: LaunchBotAction, timeoutMs = 20_000): Promise<BotCheckFields> {
  if (typeof window === "undefined") return {};
  const cfg = (await fetch("/api/curve/bot-challenge", { cache: "no-store" })
    .then((r) => r.json())
    .catch(() => ({}))) as ChallengeResponse;
  if (!cfg.enabled || !cfg.siteKey) return {};
  await loadTurnstile().catch(() => {
    throw new Error(BOT_CHECK_BROWSER_MESSAGE);
  });
  const ts = window.turnstile;
  if (!ts) throw new Error(BOT_CHECK_BROWSER_MESSAGE);
  const el = document.createElement("div");
  el.style.position = "fixed";
  el.style.bottom = "8px";
  el.style.right = "8px";
  el.style.zIndex = "9999";
  document.body.appendChild(el);
  return new Promise<BotCheckFields>((resolve, reject) => {
    let id: string | null = null;
    const cleanup = () => {
      clearTimeout(timer);
      if (id !== null) {
        try {
          ts.remove(id);
        } catch {
          /* ignore */
        }
      }
      el.remove();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(BOT_CHECK_BROWSER_MESSAGE));
    }, timeoutMs);
    try {
      id = ts.render(el, {
        sitekey: cfg.siteKey,
        action,
        appearance: "interaction-only",
        callback: (t: string) => {
          cleanup();
          resolve({ turnstileToken: t });
        },
        "error-callback": () => {
          cleanup();
          reject(new Error(BOT_CHECK_BROWSER_MESSAGE));
        },
      });
    } catch {
      cleanup();
      reject(new Error(BOT_CHECK_BROWSER_MESSAGE));
    }
  });
}
