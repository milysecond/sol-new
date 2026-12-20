/**
 * Soft arrival chime for the header live-visitor counter (Web Audio, no audio files).
 * Preference is persisted in localStorage ("solnew:presence-sound"); default ON.
 * Browsers block AudioContext until a user gesture, so every call is best-effort
 * and never throws.
 */
export const PRESENCE_SOUND_KEY = "solnew:presence-sound";
export const ARRIVAL_SOUND_COOLDOWN_MS = 1500;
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

/** Pure cooldown check so bursts of arrivals only chime once per ~1.5s. */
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
