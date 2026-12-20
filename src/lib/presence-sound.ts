/**
 * Soft arrival chime for the header live-visitor counter (Web Audio, no audio files).
 * Preference is persisted in localStorage ("solnew:presence-sound"); default ON.
 * Browsers block AudioContext until a user gesture, so every call is best-effort
 * and never throws.
 */
export const PRESENCE_SOUND_KEY = "solnew:presence-sound";
/** Cross-tab cooldown: at most one arrival chime per browser every 20s. */
export const ARRIVAL_SOUND_COOLDOWN_MS = 20_000;
/** localStorage key holding the last arrival chime time (ms) across all tabs. */
export const PRESENCE_CHIME_AT_KEY = "solnew:presence-chime-at";
/** localStorage key holding recently announced arrival cities (shared across tabs). */
export const PRESENCE_CITY_SEEN_KEY = "solnew:presence-city-seen";
export const ARRIVAL_CHIME_GAIN = 0.07;

/** Parse the stored preference. Anything other than "off"/"0" means ON (default). */
export function parseSoundPref(raw: string | null | undefined): boolean {
  return !(raw === "off" || raw === "0");
}

export function isPresenceSoundOn(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return parseSoundPref(localStorage.getItem(PRESENCE_SOUND_KEY));
  } catch {
    return true;
  }
}

export function setPresenceSoundOn(on: boolean): void {
  try {
    localStorage.setItem(PRESENCE_SOUND_KEY, on ? "on" : "off");
  } catch {
    /* ignore */
  }
}

/** Pure cooldown check so bursts of arrivals only chime once per cooldown window. */
export function shouldPlayArrival(now: number, lastPlayedAt: number, cooldownMs = ARRIVAL_SOUND_COOLDOWN_MS): boolean {
  return now - lastPlayedAt >= cooldownMs;
}

type AudioContextCtor = typeof AudioContext;
let ctx: AudioContext | null = null;
let lastPlayedAt = -Infinity;
let unlockInstalled = false;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const Ctor: AudioContextCtor | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    return ctx;
  } catch {
    return null;
  }
}

/** Resume the shared AudioContext (must run inside / after a user gesture). */
export function unlockPresenceAudio(): void {
  const c = getCtx();
  if (!c) return;
  try {
    if (c.state === "suspended") void c.resume().catch(() => {});
  } catch {
    /* ignore */
  }
}

/** Install listeners that unlock audio on the first pointer/key gesture. */
export function installPresenceAudioUnlock(): () => void {
  if (typeof window === "undefined" || unlockInstalled) return () => {};
  unlockInstalled = true;
  const once = () => {
    unlockPresenceAudio();
    window.removeEventListener("pointerdown", once);
    window.removeEventListener("keydown", once);
  };
  window.addEventListener("pointerdown", once, { passive: true });
  window.addEventListener("keydown", once);
  return () => {
    window.removeEventListener("pointerdown", once);
    window.removeEventListener("keydown", once);
    unlockInstalled = false;
  };
}

function tone(c: AudioContext, freq: number, start: number, dur: number, peak: number) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/**
 * Play the two-note ascending chime (E6 -> B6, ~220ms total) at low volume.
 * Respects the saved mute preference unless force (preview when unmuting).
 * Returns true if a chime was scheduled.
 */
export function playArrivalChime(opts: { force?: boolean; ignoreCooldown?: boolean } = {}): boolean {
  try {
    if (!opts.force && !isPresenceSoundOn()) return false;
    const now = Date.now();
    if (!opts.ignoreCooldown && !shouldPlayArrival(now, lastPlayedAt)) return false;
    const c = getCtx();
    if (!c) return false;
    if (c.state !== "running") {
      try {
        void c.resume().catch(() => {});
      } catch {
        /* ignore */
      }
      return false;
    }
    lastPlayedAt = now;
    const t = c.currentTime + 0.005;
    tone(c, 1318.5, t, 0.12, ARRIVAL_CHIME_GAIN);
    tone(c, 1975.5, t + 0.09, 0.13, ARRIVAL_CHIME_GAIN * 0.85);
    return true;
  } catch {
    return false;
  }
}

type SimpleStorage = Pick<Storage, "getItem" | "setItem">;

function ls(): SimpleStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Only the visible, focused tab may chime, so background tabs / other windows stay silent.
 */
export function isActivePresenceTab(
  doc: { visibilityState?: string; hasFocus?: () => boolean } | undefined =
    typeof document === "undefined" ? undefined : document,
): boolean {
  if (!doc) return false;
  if (doc.visibilityState !== "visible") return false;
  try {
    return typeof doc.hasFocus === "function" ? doc.hasFocus() : true;
  } catch {
    return true;
  }
}

/**
 * Cross-tab chime claim: returns true for at most one caller (across all tabs of this
 * browser) per cooldown window, and records the claim time in localStorage.
 */
export function claimCrossTabChime(
  now = Date.now(),
  cooldownMs = ARRIVAL_SOUND_COOLDOWN_MS,
  storage: SimpleStorage | null = ls(),
): boolean {
  if (!storage) return true;
  try {
    const last = Number(storage.getItem(PRESENCE_CHIME_AT_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < cooldownMs && now >= last) return false;
    storage.setItem(PRESENCE_CHIME_AT_KEY, String(now));
    return true;
  } catch {
    return true;
  }
}

/** Read the cross-tab map of recently announced arrival cities. */
export function readCitySeen(storage: SimpleStorage | null = ls()): Record<string, number> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PRESENCE_CITY_SEEN_KEY);
    const j = raw ? JSON.parse(raw) : {};
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === "number") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export function writeCitySeen(seen: Record<string, number>, storage: SimpleStorage | null = ls()): void {
  if (!storage) return;
  try {
    storage.setItem(PRESENCE_CITY_SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* ignore */
  }
}
