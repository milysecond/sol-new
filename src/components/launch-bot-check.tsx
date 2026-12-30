"use client";

/**
 * Bot check for free (sponsored) Curve launches.
 *
 * Renders a Cloudflare Turnstile widget (invisible unless interaction is
 * needed). getBotCheck() returns the fields to add to POST /api/curve/build.
 * If the widget cannot load or produce a token (e.g. inside the iOS app's
 * WKWebView, which sends the cross-origin challenge frame to Safari), it
 * falls back to a server-issued proof-of-work that the server also verifies.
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

export type BotCheckFields = { turnstileToken?: string; pow?: { challenge: string; solution: string } };

type ChallengeResponse = {
  ok?: boolean;
  enabled?: boolean;
  siteKey?: string | null;
  pow?: { challenge: string; difficulty: number; expiresAt: number };
};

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

function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const b of bytes) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    for (let i = 7; i >= 0; i--) {
      if ((b >> i) & 1) return bits;
      bits++;
    }
  }
  return bits;
}

async function solvePow(challenge: string, difficulty: number): Promise<string> {
  const enc = new TextEncoder();
  for (let i = 0; ; i++) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(challenge + ":" + i)));
    if (leadingZeroBits(digest) >= difficulty) return String(i);
    if (i % 2000 === 1999) await new Promise((r) => setTimeout(r, 0));
  }
}

export function useLaunchBotCheck(owner: string | null, active: boolean) {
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
          action: "curve_launch",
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
  }, [active, siteKey]);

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

  const powFallback = async (): Promise<BotCheckFields> => {
    if (!owner) throw new Error("Connect a wallet first");
    const res = await fetch("/api/curve/bot-challenge?owner=" + encodeURIComponent(owner), { cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as ChallengeResponse;
    if (!data.enabled) return {};
    if (!data.pow) throw new Error("Could not start the bot check. Try again.");
    const solution = await solvePow(data.pow.challenge, data.pow.difficulty);
    return { pow: { challenge: data.pow.challenge, solution } };
  };

  /** Fields for the build request. Empty object when the bot check is disabled server-side. */
  const getBotCheck = useCallback(async (): Promise<BotCheckFields> => {
    if (!active) return {};
    if (checkedConfig && !siteKey) return {};
    if (!failed && siteKey) {
      const t = await waitForToken(15_000);
      if (t) return { turnstileToken: t };
    }
    return powFallback();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, failed, owner, siteKey, checkedConfig]);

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
