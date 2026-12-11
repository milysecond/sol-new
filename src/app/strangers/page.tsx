"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Flag, Mic, MicOff, Send, Video, VideoOff } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";

/* ── types & constants ─────────────────────────────────────────────────── */

type Mode = "text" | "video";
type Phase = "landing" | "waiting" | "chatting" | "ended";
type LogItem = { key: string; kind: "system" | "you" | "stranger"; text: string };
type Signal = { id: number; kind: "offer" | "answer" | "ice" | "bye"; payload: unknown };
type PollRes = {
  ok: boolean;
  error?: string;
  code?: string;
  state: "idle" | "waiting" | "matched" | "ended";
  roomId?: string | null;
  mode?: Mode;
  role?: "a" | "b" | null;
  sharedInterests?: string[];
  messages?: { id: number; from: "you" | "stranger"; body: string }[];
  signals?: Signal[];
  strangerTyping?: boolean;
  endedBy?: "you" | "stranger" | "timeout" | "report" | null;
  onlineCount?: number;
};
type JoinRes = PollRes & { sessionId: string; sessionToken?: string; interests: string[] };

const SESSION_KEY = "solnew.strangers.session";
const MAX_CHARS = 500;
const STUN: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

function loadSession(): { id: string; token: string } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null") as { id?: string; token?: string } | null;
    return v?.id && v?.token ? { id: v.id, token: v.token } : null;
  } catch {
    return null;
  }
}
function saveSession(id: string, token: string) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id, token }));
  } catch {
    /* private mode */
  }
}
function clearSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode */
  }
}

async function api<T extends { ok: boolean }>(path: string, body?: Record<string, unknown>): Promise<T & { status: number }> {
  const s = loadSession();
  const headers: Record<string, string> = {};
  if (s) {
    headers["x-strangers-id"] = s.id;
    headers["x-strangers-token"] = s.token;
  }
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(`/api/strangers/${path}`, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const j = (await res.json().catch(() => ({ ok: false, error: "Network error" }))) as T;
  return { ...j, status: res.status };
}


const btn =
  "inline-flex items-center justify-center gap-1.5 rounded-xl border border-black/10 dark:border-white/10 px-3 min-h-[40px] text-sm font-semibold transition disabled:opacity-40";

/* ── page ──────────────────────────────────────────────────────────────── */

export default function StrangersPage() {
  const [phase, setPhase] = useState<Phase>("landing");
  const [mode, setMode] = useState<Mode>("text");
  const [online, setOnline] = useState<number | null>(null);
  const [log, setLog] = useState<LogItem[]>([]);
  const [draft, setDraft] = useState("");
  const [strangerTyping, setStrangerTyping] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [confirmReport, setConfirmReport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [remoteLive, setRemoteLive] = useState(false);
  const [hasStream, setHasStream] = useState(false);

  const phaseRef = useRef<Phase>("landing");
  const modeRef = useRef<Mode>("text");
  const roomRef = useRef<string | null>(null);
  const roleRef = useRef<"a" | "b" | null>(null);
  const afterIdRef = useRef(0);
  const afterSignalRef = useRef(0);
  const seenRef = useRef<Set<number>>(new Set());
  const pollingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingRef = useRef(0);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEscRef = useRef(0);
  const keySeq = useRef(0);

  const setPhaseBoth = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const pushLog = useCallback((kind: LogItem["kind"], text: string) => {
    keySeq.current += 1;
    const key = `${kind}-${keySeq.current}`;
    setLog((l) => [...l.slice(-300), { key, kind, text }]);
  }, []);

  /* ── WebRTC ── */

  const closePeer = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    pendingIceRef.current = [];
    signalChainRef.current = Promise.resolve();
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    setRemoteLive(false);
  }, []);

  const stopMedia = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
  }, []);

  const sendSignal = useCallback(async (kind: Signal["kind"], payload: unknown) => {
    await api("signal", { kind, payload }).catch(() => undefined);
  }, []);

  const startPeer = useCallback(
    async (role: "a" | "b") => {
      closePeer();
      const stream = localStreamRef.current;
      if (!stream || typeof RTCPeerConnection === "undefined") return;
      const pc = new RTCPeerConnection({ iceServers: STUN });
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.onicecandidate = (e) => {
        if (e.candidate) void sendSignal("ice", e.candidate.toJSON());
      };
      pc.ontrack = (e) => {
        const [remote] = e.streams;
        if (remoteVideoRef.current && remote) {
          remoteVideoRef.current.srcObject = remote;
          void remoteVideoRef.current.play().catch(() => undefined);
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc !== pcRef.current) return;
        if (pc.connectionState === "connected") setRemoteLive(true);
        if (pc.connectionState === "failed") {
          pushLog("system", "Video didn't connect — keep chatting by text.");
        }
      };
      if (role === "a") {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendSignal("offer", { type: offer.type, sdp: offer.sdp });
      }
    },
    [closePeer, pushLog, sendSignal],
  );

  const handleSignal = useCallback(
    async (s: Signal) => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        if (s.kind === "offer" && roleRef.current === "b") {
          await pc.setRemoteDescription(s.payload as RTCSessionDescriptionInit);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendSignal("answer", { type: answer.type, sdp: answer.sdp });
          for (const c of pendingIceRef.current.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
        } else if (s.kind === "answer" && roleRef.current === "a") {
          await pc.setRemoteDescription(s.payload as RTCSessionDescriptionInit);
          for (const c of pendingIceRef.current.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
        } else if (s.kind === "ice" && s.payload) {
          if (pc.remoteDescription) await pc.addIceCandidate(s.payload as RTCIceCandidateInit).catch(() => undefined);
          else pendingIceRef.current.push(s.payload as RTCIceCandidateInit);
        }
      } catch {
        /* a bad signal just leaves video off; text keeps working */
      }
    },
    [sendSignal],
  );

  /* ── chat state machine ── */

  const stopPolling = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const enterRoom = useCallback(
    (roomId: string, _shared: string[], role: "a" | "b" | null, roomMode: Mode) => {
      roomRef.current = roomId;
      roleRef.current = role;
      afterIdRef.current = 0;
      afterSignalRef.current = 0;
      seenRef.current = new Set();
      setStrangerTyping(false);
      setConfirmSkip(false);
      setConfirmReport(false);
      setPhaseBoth("chatting");
      pushLog("system", "Connected. Say hi.");
      if (roomMode === "video" && role) void startPeer(role);
      setTimeout(() => inputRef.current?.focus(), 50);
    },
    [pushLog, startPeer],
  );

  const endRoom = useCallback(
    (by: PollRes["endedBy"]) => {
      roomRef.current = null;
      closePeer();
      setStrangerTyping(false);
      setConfirmSkip(false);
      setConfirmReport(false);
      setPhaseBoth("ended");
      pushLog("system", by === "report" ? "Reported. Disconnected." : "Disconnected.");
    },
    [closePeer, pushLog],
  );

  const tick = useCallback(async () => {
    if (pollingRef.current) return;
    const p = phaseRef.current;
    if (p !== "waiting" && p !== "chatting") return;
    pollingRef.current = true;
    let next = p === "chatting" ? 1000 : 1500;
    try {
      const qs = `afterId=${afterIdRef.current}&afterSignalId=${afterSignalRef.current}`;
      const r = await api<PollRes>(`poll?${qs}`);
      if (r.status === 401) {
        // Session expired (e.g. tab slept): start over with a fresh one.
        clearSession();
        if (phaseRef.current === "waiting") {
          const j = await api<JoinRes>("join", { mode: modeRef.current, });
          if (j.ok && j.sessionToken) saveSession(j.sessionId, j.sessionToken);
        } else if (phaseRef.current === "chatting") {
          endRoom("timeout");
        }
        return;
      }
      if (!r.ok) return;
      if (typeof r.onlineCount === "number") setOnline(r.onlineCount);
      if (phaseRef.current === "waiting" && r.state === "matched" && r.roomId) {
        enterRoom(r.roomId, r.sharedInterests || [], r.role || null, r.mode || "text");
      }
      if (phaseRef.current === "chatting" && r.roomId === roomRef.current) {
        for (const m of r.messages || []) {
          afterIdRef.current = Math.max(afterIdRef.current, m.id);
          if (seenRef.current.has(m.id)) continue;
          seenRef.current.add(m.id);
          pushLog(m.from, m.body);
        }
        for (const s of r.signals || []) {
          afterSignalRef.current = Math.max(afterSignalRef.current, s.id);
          signalChainRef.current = signalChainRef.current.then(() => handleSignal(s));
        }
        setStrangerTyping(Boolean(r.strangerTyping));
        if (r.state === "ended") endRoom(r.endedBy);
        else if (r.mode === "video" && !pcRef.current?.remoteDescription) next = 500;
      }
    } catch {
      next = 3000;
    } finally {
      pollingRef.current = false;
      const now = phaseRef.current;
      if (now === "waiting" || now === "chatting") {
        stopPolling();
        timerRef.current = setTimeout(() => void tick(), next);
      }
    }
  }, [endRoom, enterRoom, handleSignal, pushLog, stopPolling]);

  const start = useCallback(
    async (fresh: boolean) => {
      setError(null);
      setBusy(true);
      stopPolling();
      closePeer();
      let m = modeRef.current;
      if (m === "video" && !localStreamRef.current) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
          localStreamRef.current = stream;
          setHasStream(true);
          setMicOn(true);
          setCamOn(true);
        } catch {
          m = "text";
          modeRef.current = "text";
          setMode("text");
          pushLog("system", "Couldn't open camera — switched to text.");
        }
      }
      if (fresh) setLog([]);
      roomRef.current = null;
      setPhaseBoth("waiting");
      pushLog("system", "Finding someone…");
      try {
        const j = await api<JoinRes>("join", { mode: m });
        if (j.status === 401 || (!j.ok && j.code === "session")) clearSession();
        if (!j.ok) {
          setError("Couldn't start. Try again.");
          setPhaseBoth(fresh ? "landing" : "ended");
          return;
        }
        if (j.sessionToken) saveSession(j.sessionId, j.sessionToken);
        if (typeof j.onlineCount === "number") setOnline(j.onlineCount);
        if (j.state === "matched" && j.roomId) {
          // The joiner is always user b (the waiting partner sends the offer).
          enterRoom(j.roomId, j.sharedInterests || [], "b", j.mode || m);
        }
      } catch {
        setError("Couldn't start. Check your internet and try again.");
        setPhaseBoth(fresh ? "landing" : "ended");
        return;
      } finally {
        setBusy(false);
      }
      stopPolling();
      timerRef.current = setTimeout(() => void tick(), 600);
    },
    [closePeer, enterRoom, pushLog, stopPolling, tick],
  );

  const stop = useCallback(async () => {
    stopPolling();
    roomRef.current = null;
    closePeer();
    setStrangerTyping(false);
    setConfirmSkip(false);
    setConfirmReport(false);
    setPhaseBoth("ended");
    pushLog("system", "Disconnected.");
    await api("leave", {}).catch(() => undefined);
  }, [closePeer, pushLog, stopPolling]);

  const next = useCallback(async () => {
    if (phaseRef.current === "chatting") {
      roomRef.current = null;
      closePeer();
      pushLog("system", "Disconnected.");
    }
    // join closes the old room server-side and re-queues in one call.
    await start(false);
  }, [closePeer, pushLog, start]);

  /** Esc / Next: first tap arms, second tap skips. */
  const onEsc = useCallback(() => {
    const p = phaseRef.current;
    if (p === "ended") return void start(false);
    if (p === "waiting") return void stop();
    if (p !== "chatting") return;
    if (!confirmSkip) {
      setConfirmSkip(true);
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
      skipTimerRef.current = setTimeout(() => setConfirmSkip(false), 3000);
      return;
    }
    setConfirmSkip(false);
    void next();
  }, [confirmSkip, next, start, stop]);

  const onReport = useCallback(async () => {
    if (!confirmReport) {
      setConfirmReport(true);
      setTimeout(() => setConfirmReport(false), 4000);
      return;
    }
    setConfirmReport(false);
    stopPolling();
    await api("report", { reason: "user report" }).catch(() => null);
    roomRef.current = null;
    closePeer();
    pushLog("system", "Reported. Disconnected.");
    await start(false);
  }, [closePeer, confirmReport, pushLog, start, stopPolling]);

  const send = useCallback(async () => {
    const body = draft.trim();
    if (!body || phaseRef.current !== "chatting") return;
    if (body.length > MAX_CHARS) return setError("That message is too long.");
    setDraft("");
    setError(null);
    lastTypingRef.current = 0;
    const r = await api<{ ok: boolean; id: number; body: string; error?: string }>("message", { body }).catch(() => null);
    if (!r?.ok || !r) {
      setError("Message didn't send. Try again.");
      setDraft(body);
      return;
    }
    if (!seenRef.current.has(r.id)) {
      seenRef.current.add(r.id);
      pushLog("you", r.body);
    }
  }, [draft, pushLog]);

  const onDraft = (v: string) => {
    setDraft(v.slice(0, MAX_CHARS));
    const now = Date.now();
    if (v.trim() && phaseRef.current === "chatting" && now - lastTypingRef.current > 2000) {
      lastTypingRef.current = now;
      void api("typing", { typing: true }).catch(() => undefined);
    }
  };

  /* ── effects ── */

  // Landing: live "X online" without a session.
  useEffect(() => {
    if (phase !== "landing") return;
    let alive = true;
    const load = () =>
      fetch("/api/strangers/poll", { cache: "no-store" })
        .then((r) => r.json() as Promise<PollRes>)
        .then((j) => {
          if (alive && typeof j.onlineCount === "number") setOnline(j.onlineCount);
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [phase]);

  // Desktop: Esc arms skip, a second Esc within 3s skips.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || phaseRef.current === "landing") return;
      e.preventDefault();
      const now = Date.now();
      if (phaseRef.current === "chatting" && now - lastEscRef.current < 3000) {
        lastEscRef.current = 0;
        setConfirmSkip(false);
        void next();
        return;
      }
      lastEscRef.current = now;
      onEsc();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, onEsc]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "end" });
  }, [log, strangerTyping]);

  // Attach the local preview whenever the video tile mounts.
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current && localVideoRef.current.srcObject !== localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      void localVideoRef.current.play().catch(() => undefined);
    }
  });

  // Leave cleanly when the tab closes.
  useEffect(() => {
    const bye = () => {
      const s = loadSession();
      if (!s || (phaseRef.current !== "waiting" && phaseRef.current !== "chatting")) return;
      void fetch("/api/strangers/leave", {
        method: "POST",
        keepalive: true,
        headers: { "x-strangers-id": s.id, "x-strangers-token": s.token },
      }).catch(() => undefined);
    };
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      stopPolling();
      closePeer();
      stopMedia();
    };
  }, [closePeer, stopMedia, stopPolling]);

  const toggleMic = () => {
    const on = !micOn;
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = on));
    setMicOn(on);
  };
  const toggleCam = () => {
    const on = !camOn;
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = on));
    setCamOn(on);
  };

  const onlinePill = (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-black/10 dark:border-white/10 px-2.5 py-1 text-xs font-medium text-gray-600 dark:text-white/60" data-testid="strangers-online">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
      {online == null ? "…" : online.toLocaleString()} online
    </span>
  );

  /* ── landing ── */

  if (phase === "landing") {
    return (
      <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <main className="flex-1 w-full max-w-sm mx-auto px-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-8 flex flex-col items-center justify-center text-center gap-6">
          <div className="flex flex-col items-center gap-2.5">
            <h1 className="text-3xl font-bold tracking-tight">Strangers</h1>
            {onlinePill}
          </div>

          <div className="w-full flex flex-col items-center gap-3">
            <div className="inline-flex rounded-full bg-black/5 dark:bg-white/10 p-0.5 text-xs font-semibold" role="radiogroup" aria-label="Chat mode">
              {(
                [
                  ["text", "Text"],
                  ["video", "Video"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => {
                    modeRef.current = m;
                    setMode(m);
                  }}
                  className={`rounded-full px-4 py-1.5 transition ${
                    mode === m ? "bg-white dark:bg-white/20 text-gray-900 dark:text-white shadow-sm" : "text-gray-500 dark:text-white/50"
                  }`}
                  data-testid={`strangers-mode-${m}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void start(true)}
              disabled={busy}
              className="w-full rounded-2xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-white text-lg font-semibold min-h-[56px] flex items-center justify-center gap-2"
              data-testid="strangers-start"
            >
              {busy && <Spinner size={16} className="w-4 h-4" />}
              Start
            </button>
            {error && <p className="text-sm text-red-500">{error}</p>}
          </div>
        </main>
        <p className="pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:pb-6 text-center text-[11px] text-gray-400 dark:text-white/30" data-testid="strangers-safety">
          18+ · Anonymous · No login
        </p>
      </div>
    );
  }

  /* ── chat ── */

  const escLabel =
    phase === "ended" ? "Next" : phase === "waiting" ? "Stop" : confirmSkip ? "Sure?" : "Next";
  const showVideo = mode === "video" && hasStream;

  return (
    <div className="h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col overflow-hidden">
      <Navbar />
      <main className="flex-1 min-h-0 w-full max-w-2xl mx-auto px-3 sm:px-4 pt-2 sm:pt-4 pb-[calc(4.25rem+env(safe-area-inset-bottom))] sm:pb-4 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-base font-bold tracking-tight truncate">Strangers</h1>
            {onlinePill}
          </div>
          <div className="flex items-center gap-1.5">
            {phase === "chatting" && (
              <button
                type="button"
                onClick={() => void onReport()}
                className={`inline-flex items-center gap-1 px-2 min-h-[40px] text-xs font-medium transition ${confirmReport ? "text-red-500" : "text-gray-400 hover:text-red-500 dark:text-white/40"}`}
                data-testid="strangers-report"
              >
                <Flag size={14} />
                {confirmReport ? "Sure?" : "Report"}
              </button>
            )}
            {phase !== "ended" && (
              <button type="button" onClick={() => void stop()} className={`${btn} text-gray-600 dark:text-white/60`} data-testid="strangers-stop">
                Stop
              </button>
            )}
          </div>
        </div>

        {showVideo && (
          <div className="relative w-full shrink-0 rounded-2xl overflow-hidden bg-black aspect-[4/3] max-h-[38dvh] sm:max-h-[44dvh]">
            <video ref={remoteVideoRef} className="absolute inset-0 h-full w-full object-cover" playsInline autoPlay />
            {!remoteLive && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-white/50">
                {phase === "chatting" ? "Connecting…" : phase === "waiting" ? "Finding someone…" : ""}
              </div>
            )}
            <video
              ref={localVideoRef}
              className="absolute right-2 bottom-2 w-[28%] max-w-[160px] aspect-[3/4] object-cover rounded-xl border border-white/20 -scale-x-100 bg-neutral-900"
              playsInline
              autoPlay
              muted
            />
            <div className="absolute left-2 bottom-2 flex gap-1.5">
              <button
                type="button"
                onClick={toggleMic}
                aria-label={micOn ? "Mute" : "Unmute"}
                className={`h-9 w-9 rounded-full flex items-center justify-center ${micOn ? "bg-white/15 text-white" : "bg-red-500 text-white"}`}
              >
                {micOn ? <Mic size={16} /> : <MicOff size={16} />}
              </button>
              <button
                type="button"
                onClick={toggleCam}
                aria-label={camOn ? "Turn camera off" : "Turn camera on"}
                className={`h-9 w-9 rounded-full flex items-center justify-center ${camOn ? "bg-white/15 text-white" : "bg-red-500 text-white"}`}
              >
                {camOn ? <Video size={16} /> : <VideoOff size={16} />}
              </button>
            </div>
          </div>
        )}

        <div
          className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-black/10 dark:border-white/10 p-3 space-y-1.5 text-[15px] sm:text-sm"
          aria-live="polite"
          data-testid="strangers-log"
        >
          {log.map((m) =>
            m.kind === "system" ? (
              <p key={m.key} className="text-xs font-medium text-gray-500 dark:text-white/45 py-0.5">
                {m.text}
              </p>
            ) : (
              <p key={m.key} className="whitespace-pre-wrap break-words leading-snug">
                <span className={`font-bold ${m.kind === "you" ? "text-sky-500" : "text-orange-500"}`}>
                  {m.kind === "you" ? "You" : "Stranger"}:
                </span>{" "}
                {m.text}
              </p>
            ),
          )}
          {strangerTyping && phase === "chatting" && (
            <p className="text-xs italic text-gray-500 dark:text-white/45" data-testid="strangers-typing">
              typing…
            </p>
          )}
          <div ref={logEndRef} />
        </div>

        {error && <p className="text-xs text-red-500">{error}</p>}

        <form
          className="flex items-stretch gap-2 shrink-0"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <button
            type="button"
            onClick={onEsc}
            disabled={busy}
            className={`shrink-0 rounded-xl px-3 sm:px-4 min-h-[48px] text-sm font-bold border transition ${
              confirmSkip
                ? "border-orange-500 bg-orange-500 text-white"
                : phase === "ended"
                  ? "border-orange-500 bg-orange-500/10 text-orange-600 dark:text-orange-300"
                  : "border-black/10 dark:border-white/10"
            }`}
            title="Esc"
            data-testid="strangers-esc"
          >
            {escLabel}
            <span className="hidden sm:block text-[10px] font-medium opacity-60">Esc</span>
          </button>
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            disabled={phase !== "chatting"}
            maxLength={MAX_CHARS}
            placeholder={phase === "chatting" ? "Say something…" : ""}
            className="flex-1 min-w-0 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-3 text-[16px] sm:text-sm placeholder:text-gray-400 dark:placeholder:text-white/30 focus:outline-none focus:border-orange-400/60 disabled:opacity-50"
            enterKeyHint="send"
            autoComplete="off"
            data-testid="strangers-input"
          />
          <button
            type="submit"
            disabled={phase !== "chatting" || !draft.trim()}
            aria-label="Send"
            className="shrink-0 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-white px-4 min-h-[48px] flex items-center justify-center"
            data-testid="strangers-send"
          >
            <Send size={16} />
          </button>
        </form>
        {draft.length > MAX_CHARS - 80 && (
          <p className="text-[11px] text-right text-gray-500 -mt-1">
            {draft.length}/{MAX_CHARS}
          </p>
        )}
      </main>
    </div>
  );
}
