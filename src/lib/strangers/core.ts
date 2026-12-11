/**
 * /strangers — Omegle-style random 1-on-1 chat.
 *
 * Anonymous, per-tab sessions on Turso. Pairing is race-safe without
 * interactive transactions: a session flips itself `waiting → searching`
 * before it looks for a partner (so nobody can claim it mid-search), then
 * claims the partner with one conditional UPDATE (`... AND status='waiting'`).
 * Only one concurrent claimer can ever see rowsAffected = 1 for a partner.
 *
 * Every function takes the DB client so tests can run on local SQLite.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Client, Row } from "@libsql/client";

export type StrangersDb = Pick<Client, "execute" | "batch">;

export type Mode = "text" | "video";
export const MODES: readonly Mode[] = ["text", "video"];

export const MAX_MESSAGE_CHARS = 500;
export const MAX_INTERESTS = 8;
export const MAX_INTEREST_CHARS = 24;
export const MAX_SIGNAL_BYTES = 16_000;
export const MAX_REPORT_REASON_CHARS = 200;
/** Waiting sessions silent this long leave the queue. */
export const WAITING_STALE_MS = 15_000;
/** Matched partner silent this long counts as disconnected. */
export const PARTNER_STALE_MS = 20_000;
/** "X online" window. */
export const ONLINE_WINDOW_MS = 20_000;
/** After this long in the queue, match anyone in the same mode. */
export const INTEREST_FALLBACK_MS = 4_000;
export const TYPING_WINDOW_MS = 3_500;
/** Delete chat content this long after a room closes. */
export const CLOSED_ROOM_RETENTION_MS = 5 * 60_000;
export const SESSION_RETENTION_MS = 60 * 60_000;
export const REPORT_RETENTION_MS = 30 * 86_400_000;

export type SignalKind = "offer" | "answer" | "ice" | "bye";
export const SIGNAL_KINDS: readonly SignalKind[] = ["offer", "answer", "ice", "bye"];

export class StrangersError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS strangers_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'text',
    interests_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'idle',
    room_id TEXT,
    typing_at INTEGER NOT NULL DEFAULT 0,
    queued_at INTEGER NOT NULL DEFAULT 0,
    last_seen_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS strangers_sessions_queue ON strangers_sessions (status, mode, queued_at)`,
  `CREATE INDEX IF NOT EXISTS strangers_sessions_seen ON strangers_sessions (last_seen_at)`,
  `CREATE TABLE IF NOT EXISTS strangers_rooms (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    shared_interests_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    closed_at INTEGER,
    closed_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS strangers_rooms_status ON strangers_rooms (status, closed_at)`,
  `CREATE TABLE IF NOT EXISTS strangers_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS strangers_messages_room ON strangers_messages (room_id, id)`,
  `CREATE TABLE IF NOT EXISTS strangers_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS strangers_signals_room ON strangers_signals (room_id, id)`,
  `CREATE TABLE IF NOT EXISTS strangers_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    reporter_id TEXT NOT NULL,
    reported_id TEXT NOT NULL,
    reason TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS strangers_reports_pair ON strangers_reports (reporter_id, reported_id)`,
  `CREATE INDEX IF NOT EXISTS strangers_reports_reported ON strangers_reports (reported_id)`,
];

const ready = new WeakMap<object, Promise<void>>();

/** Idempotent CREATE TABLE IF NOT EXISTS, once per client per isolate. */
export function ensureStrangersTables(db: StrangersDb): Promise<void> {
  let p = ready.get(db);
  if (!p) {
    p = db
      .batch(SCHEMA, "write")
      .then(() => undefined)
      .catch((e) => {
        ready.delete(db);
        throw e;
      });
    ready.set(db, p);
  }
  return p;
}

// ── helpers ────────────────────────────────────────────────────────────────

export function hashToken(token: string): string {
  return createHash("sha256").update(`strangers|${token}`).digest("hex");
}

function newId(bytes = 12): string {
  return randomBytes(bytes).toString("hex");
}

const str = (v: unknown): string => (v == null ? "" : String(v));
const num = (v: unknown): number => (v == null ? 0 : Number(v));

export function normalizeMode(v: unknown): Mode {
  return v === "video" ? "video" : "text";
}

/** Lowercase, `#`-less, [a-z0-9 ._-] tags; deduped and capped. */
export function normalizeInterests(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const t = item
      .toLowerCase()
      .replace(/^#+/, "")
      .replace(/[^a-z0-9 ._-]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_INTEREST_CHARS)
      .trim();
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= MAX_INTERESTS) break;
  }
  return out;
}

function parseInterests(json: unknown): string[] {
  try {
    return normalizeInterests(JSON.parse(str(json) || "[]"));
  } catch {
    return [];
  }
}

export function sharedInterests(a: string[], b: string[]): string[] {
  const bs = new Set(b);
  return a.filter((x) => bs.has(x));
}

/** Plain text only: strip control chars (keep newlines/tabs), trim, cap. */
export function cleanMessage(v: unknown): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, "").replace(/\r\n?/g, "\n").trim();
}

// ── sessions ───────────────────────────────────────────────────────────────

export type SessionRow = {
  id: string;
  mode: Mode;
  interests: string[];
  status: string;
  roomId: string | null;
  queuedAt: number;
  lastSeenAt: number;
};

function toSession(r: Row): SessionRow {
  return {
    id: str(r.id),
    mode: normalizeMode(r.mode),
    interests: parseInterests(r.interests_json),
    status: str(r.status),
    roomId: r.room_id == null ? null : str(r.room_id),
    queuedAt: num(r.queued_at),
    lastSeenAt: num(r.last_seen_at),
  };
}

const SESSION_COLS = "id, mode, interests_json, status, room_id, queued_at, last_seen_at";

/** Verify (id, token). Returns null on mismatch or unknown session. */
export async function authSession(
  db: StrangersDb,
  id: string | null | undefined,
  token: string | null | undefined,
): Promise<SessionRow | null> {
  if (!id || !token || id.length > 64 || token.length > 128) return null;
  const res = await db.execute({
    sql: `SELECT ${SESSION_COLS} FROM strangers_sessions WHERE id = ? AND token_hash = ? AND status != 'gone'`,
    args: [id, hashToken(token)],
  });
  const row = res.rows[0];
  return row ? toSession(row) : null;
}

async function requireSession(db: StrangersDb, id?: string | null, token?: string | null): Promise<SessionRow> {
  const s = await authSession(db, id, token);
  if (!s) throw new StrangersError("Session expired. Start again.", 401, "session");
  return s;
}

// ── cleanup ────────────────────────────────────────────────────────────────

/** Expire silent queue entries and close rooms whose member went silent. */
export async function sweep(db: StrangersDb, now: number): Promise<void> {
  await db.batch(
    [
      {
        sql: `UPDATE strangers_sessions SET status = 'gone'
              WHERE status IN ('waiting', 'searching') AND last_seen_at < ?`,
        args: [now - WAITING_STALE_MS],
      },
      {
        sql: `UPDATE strangers_rooms SET status = 'closed', closed_at = ?, closed_by = 'timeout'
              WHERE status = 'active' AND EXISTS (
                SELECT 1 FROM strangers_sessions s
                WHERE s.id IN (strangers_rooms.user_a, strangers_rooms.user_b)
                  AND (s.last_seen_at < ? OR s.status = 'gone' OR s.room_id IS NOT strangers_rooms.id)
              )`,
        args: [now, now - PARTNER_STALE_MS],
      },
    ],
    "write",
  );
}

/** Delete old chat content (messages/signals of closed rooms, idle sessions). */
export async function purge(db: StrangersDb, now: number): Promise<void> {
  const closedCutoff = now - CLOSED_ROOM_RETENTION_MS;
  await db.batch(
    [
      {
        sql: `DELETE FROM strangers_messages WHERE room_id IN (
                SELECT id FROM strangers_rooms WHERE status = 'closed' AND closed_at < ?)`,
        args: [closedCutoff],
      },
      {
        sql: `DELETE FROM strangers_signals WHERE room_id IN (
                SELECT id FROM strangers_rooms WHERE status = 'closed' AND closed_at < ?)
              OR created_at < ?`,
        args: [closedCutoff, now - SESSION_RETENTION_MS],
      },
      { sql: `DELETE FROM strangers_messages WHERE created_at < ?`, args: [now - SESSION_RETENTION_MS * 3] },
      {
        sql: `DELETE FROM strangers_rooms WHERE status = 'closed' AND closed_at < ?`,
        args: [now - SESSION_RETENTION_MS],
      },
      { sql: `DELETE FROM strangers_sessions WHERE last_seen_at < ?`, args: [now - SESSION_RETENTION_MS] },
      { sql: `DELETE FROM strangers_reports WHERE created_at < ?`, args: [now - REPORT_RETENTION_MS] },
    ],
    "write",
  );
}

export async function onlineCount(db: StrangersDb, now: number): Promise<number> {
  const res = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM strangers_sessions WHERE last_seen_at >= ? AND status != 'gone'`,
    args: [now - ONLINE_WINDOW_MS],
  });
  return num(res.rows[0]?.n);
}

// ── rooms ──────────────────────────────────────────────────────────────────

type RoomRow = {
  id: string;
  mode: Mode;
  userA: string;
  userB: string;
  shared: string[];
  status: string;
  closedBy: string | null;
};

async function getRoom(db: StrangersDb, roomId: string): Promise<RoomRow | null> {
  const res = await db.execute({
    sql: `SELECT id, mode, user_a, user_b, shared_interests_json, status, closed_by FROM strangers_rooms WHERE id = ?`,
    args: [roomId],
  });
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: str(r.id),
    mode: normalizeMode(r.mode),
    userA: str(r.user_a),
    userB: str(r.user_b),
    shared: parseInterests(r.shared_interests_json),
    status: str(r.status),
    closedBy: r.closed_by == null ? null : str(r.closed_by),
  };
}

/** Close an active room and drop both members out of 'matched'. */
async function closeRoom(db: StrangersDb, roomId: string, closedBy: string, now: number): Promise<boolean> {
  const [closed] = await db.batch(
    [
      {
        sql: `UPDATE strangers_rooms SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ? AND status = 'active'`,
        args: [now, closedBy, roomId],
      },
      {
        sql: `UPDATE strangers_sessions SET status = 'idle', typing_at = 0 WHERE room_id = ? AND status = 'matched'`,
        args: [roomId],
      },
    ],
    "write",
  );
  return (closed?.rowsAffected ?? 0) > 0;
}

// ── matching ───────────────────────────────────────────────────────────────

export type MatchInfo = { roomId: string; sharedInterests: string[] };

function flexible(interests: string[], queuedAt: number, now: number): boolean {
  return interests.length === 0 || now - queuedAt >= INTEREST_FALLBACK_MS;
}

/**
 * Try to pair `me` (who must be 'waiting') with a compatible waiting stranger.
 * Returns the room on success; null if `me` stays queued. If someone else
 * claimed `me` meanwhile, returns their room.
 */
export async function tryMatch(db: StrangersDb, meId: string, now: number): Promise<MatchInfo | null> {
  // Lock myself out of the claimable pool while I search.
  const lock = await db.execute({
    sql: `UPDATE strangers_sessions SET status = 'searching' WHERE id = ? AND status = 'waiting'`,
    args: [meId],
  });
  if (lock.rowsAffected !== 1) return null;

  const meRes = await db.execute({ sql: `SELECT ${SESSION_COLS} FROM strangers_sessions WHERE id = ?`, args: [meId] });
  const me = meRes.rows[0] ? toSession(meRes.rows[0]) : null;
  if (!me) return null;

  const cands = await db.execute({
    sql: `SELECT ${SESSION_COLS} FROM strangers_sessions s
          WHERE s.status = 'waiting' AND s.mode = ? AND s.id != ? AND s.last_seen_at >= ?
            AND NOT EXISTS (
              SELECT 1 FROM strangers_reports r
              WHERE (r.reporter_id = ? AND r.reported_id = s.id) OR (r.reporter_id = s.id AND r.reported_id = ?)
            )
          ORDER BY s.queued_at ASC LIMIT 50`,
    args: [me.mode, me.id, now - WAITING_STALE_MS, me.id, me.id],
  });

  const meFlex = flexible(me.interests, me.queuedAt, now);
  const ranked = cands.rows
    .map(toSession)
    .map((c) => ({ c, shared: sharedInterests(me.interests, c.interests) }))
    .filter(({ c, shared }) => shared.length > 0 || (meFlex && flexible(c.interests, c.queuedAt, now)))
    .sort((x, y) => y.shared.length - x.shared.length || x.c.queuedAt - y.c.queuedAt);

  for (const { c, shared } of ranked) {
    const roomId = newId();
    // The atomic claim: only one claimer can flip this partner out of 'waiting'.
    const claim = await db.execute({
      sql: `UPDATE strangers_sessions SET status = 'matched', room_id = ?, typing_at = 0
            WHERE id = ? AND status = 'waiting' AND mode = ?`,
      args: [roomId, c.id, me.mode],
    });
    if (claim.rowsAffected !== 1) continue;
    await db.batch(
      [
        {
          sql: `INSERT INTO strangers_rooms (id, mode, user_a, user_b, shared_interests_json, status, created_at)
                VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          // user_a (the queued partner) starts the WebRTC offer.
          args: [roomId, me.mode, c.id, me.id, JSON.stringify(shared), now],
        },
        {
          sql: `UPDATE strangers_sessions SET status = 'matched', room_id = ?, typing_at = 0 WHERE id = ? AND status = 'searching'`,
          args: [roomId, me.id],
        },
      ],
      "write",
    );
    return { roomId, sharedInterests: shared };
  }

  // Nobody suitable: back into the queue (only if still mine to change).
  await db.execute({
    sql: `UPDATE strangers_sessions SET status = 'waiting' WHERE id = ? AND status = 'searching'`,
    args: [me.id],
  });
  return null;
}

// ── API operations ─────────────────────────────────────────────────────────

export type JoinInput = {
  sessionId?: string | null;
  sessionToken?: string | null;
  mode?: unknown;
  interests?: unknown;
};

export type JoinResult = {
  sessionId: string;
  /** Only returned when a new session was created. */
  sessionToken?: string;
  state: "waiting" | "matched";
  roomId: string | null;
  mode: Mode;
  interests: string[];
  sharedInterests: string[];
  onlineCount: number;
};

/** Register/refresh a session, leave any current room, then queue + try to pair. */
export async function join(db: StrangersDb, input: JoinInput, now = Date.now()): Promise<JoinResult> {
  await ensureStrangersTables(db);
  await sweep(db, now);

  const mode = normalizeMode(input.mode);
  const interests = normalizeInterests(input.interests);
  let session = await authSession(db, input.sessionId, input.sessionToken);
  let newToken: string | undefined;

  if (session?.roomId && session.status === "matched") {
    await closeRoom(db, session.roomId, session.id, now);
  }

  if (!session) {
    const id = newId();
    newToken = randomBytes(24).toString("base64url");
    await db.execute({
      sql: `INSERT INTO strangers_sessions (id, token_hash, mode, interests_json, status, room_id, typing_at, queued_at, last_seen_at, created_at)
            VALUES (?, ?, ?, ?, 'waiting', NULL, 0, ?, ?, ?)`,
      args: [id, hashToken(newToken), mode, JSON.stringify(interests), now, now, now],
    });
    session = { id, mode, interests, status: "waiting", roomId: null, queuedAt: now, lastSeenAt: now };
  } else {
    await db.execute({
      sql: `UPDATE strangers_sessions SET mode = ?, interests_json = ?, status = 'waiting', room_id = NULL,
              typing_at = 0, queued_at = ?, last_seen_at = ? WHERE id = ?`,
      args: [mode, JSON.stringify(interests), now, now, session.id],
    });
  }

  const match = await tryMatch(db, session.id, now);
  let state: JoinResult["state"] = "waiting";
  let roomId: string | null = null;
  let shared: string[] = [];
  if (match) {
    state = "matched";
    roomId = match.roomId;
    shared = match.sharedInterests;
  }

  return {
    sessionId: session.id,
    ...(newToken ? { sessionToken: newToken } : {}),
    state,
    roomId,
    mode,
    interests,
    sharedInterests: shared,
    onlineCount: await onlineCount(db, now),
  };
}

export type PollMessage = { id: number; from: "you" | "stranger"; body: string; at: number };
export type PollSignal = { id: number; kind: SignalKind; payload: unknown };

export type PollResult = {
  state: "idle" | "waiting" | "matched" | "ended";
  roomId: string | null;
  mode: Mode;
  /** In video rooms user "a" sends the WebRTC offer. */
  role: "a" | "b" | null;
  sharedInterests: string[];
  messages: PollMessage[];
  signals: PollSignal[];
  strangerTyping: boolean;
  /** Why the room ended: you left, stranger left, stranger timed out, or you reported them. */
  endedBy: "you" | "stranger" | "timeout" | "report" | null;
  onlineCount: number;
};

export type PollInput = { sessionId?: string | null; sessionToken?: string | null; afterId?: unknown; afterSignalId?: unknown };

export async function poll(db: StrangersDb, input: PollInput, now = Date.now()): Promise<PollResult> {
  await ensureStrangersTables(db);
  const me = await requireSession(db, input.sessionId, input.sessionToken);
  await db.execute({ sql: `UPDATE strangers_sessions SET last_seen_at = ? WHERE id = ?`, args: [now, me.id] });

  const base: PollResult = {
    state: "idle",
    roomId: null,
    mode: me.mode,
    role: null,
    sharedInterests: [],
    messages: [],
    signals: [],
    strangerTyping: false,
    endedBy: null,
    onlineCount: 0,
  };

  let status = me.status;
  let roomId = me.roomId;
  if (status === "searching") {
    // A search that never finished (e.g. a dropped request): re-queue.
    await db.execute({
      sql: `UPDATE strangers_sessions SET status = 'waiting' WHERE id = ? AND status = 'searching'`,
      args: [me.id],
    });
    status = "waiting";
  }
  if (status === "waiting") {
    if (Math.random() < 0.2) await sweep(db, now);
    const m = await tryMatch(db, me.id, now);
    if (m) {
      status = "matched";
      roomId = m.roomId;
    } else {
      // Someone may have claimed me between the reads.
      const fresh = await db.execute({ sql: `SELECT status, room_id FROM strangers_sessions WHERE id = ?`, args: [me.id] });
      status = str(fresh.rows[0]?.status);
      roomId = fresh.rows[0]?.room_id == null ? null : str(fresh.rows[0]?.room_id);
    }
  }

  if (Math.random() < 0.02) await purge(db, now).catch(() => {});

  if (!roomId) {
    return { ...base, state: status === "waiting" || status === "searching" ? "waiting" : "idle", onlineCount: await onlineCount(db, now) };
  }

  let room = await getRoom(db, roomId);
  // Matched but the room row isn't written yet (claim in flight): still pairing.
  if (!room) return { ...base, state: status === "matched" ? "waiting" : "idle", onlineCount: await onlineCount(db, now) };
  const partnerId = room.userA === me.id ? room.userB : room.userA;
  const role: "a" | "b" = room.userA === me.id ? "a" : "b";

  const afterId = Math.max(0, Math.floor(Number(input.afterId) || 0));
  const afterSignalId = Math.max(0, Math.floor(Number(input.afterSignalId) || 0));

  const [partnerRes, msgs, sigs] = await db.batch(
    [
      { sql: `SELECT status, room_id, typing_at, last_seen_at FROM strangers_sessions WHERE id = ?`, args: [partnerId] },
      {
        sql: `SELECT id, sender_id, body, created_at FROM strangers_messages WHERE room_id = ? AND id > ? ORDER BY id ASC LIMIT 100`,
        args: [roomId, afterId],
      },
      {
        sql: `SELECT id, kind, payload_json FROM strangers_signals WHERE room_id = ? AND sender_id = ? AND id > ? ORDER BY id ASC LIMIT 100`,
        args: [roomId, partnerId, afterSignalId],
      },
    ],
    "read",
  );

  const partner = partnerRes?.rows[0];
  if (room.status === "active") {
    const gone =
      !partner ||
      num(partner.last_seen_at) < now - PARTNER_STALE_MS ||
      str(partner.status) === "gone" ||
      str(partner.room_id) !== roomId;
    if (gone) {
      await closeRoom(db, roomId, "timeout", now);
      room = { ...room, status: "closed", closedBy: "timeout" };
    }
  }

  const ended = room.status !== "active";
  let endedBy: PollResult["endedBy"] = null;
  if (ended) {
    const by = room.closedBy || "";
    // The reported side just sees an ordinary disconnect.
    endedBy = by === me.id ? "you" : by === `report:${me.id}` ? "report" : by === "timeout" ? "timeout" : "stranger";
  }

  return {
    state: ended ? "ended" : "matched",
    roomId,
    mode: room.mode,
    role,
    sharedInterests: room.shared,
    messages: (msgs?.rows ?? []).map((r) => ({
      id: num(r.id),
      from: str(r.sender_id) === me.id ? "you" : "stranger",
      body: str(r.body),
      at: num(r.created_at),
    })),
    signals: ended
      ? []
      : (sigs?.rows ?? []).map((r) => {
          let payload: unknown = null;
          try {
            payload = JSON.parse(str(r.payload_json));
          } catch {
            /* ignore */
          }
          return { id: num(r.id), kind: str(r.kind) as SignalKind, payload };
        }),
    strangerTyping: !ended && !!partner && num(partner.typing_at) >= now - TYPING_WINDOW_MS,
    endedBy,
    onlineCount: await onlineCount(db, now),
  };
}

async function activeRoomFor(db: StrangersDb, me: SessionRow): Promise<RoomRow> {
  if (!me.roomId || me.status !== "matched") throw new StrangersError("You're not chatting with anyone.", 409, "no_room");
  const room = await getRoom(db, me.roomId);
  if (!room || room.status !== "active") throw new StrangersError("Stranger has disconnected.", 409, "room_closed");
  return room;
}

export type AuthInput = { sessionId?: string | null; sessionToken?: string | null };

export async function sendMessage(
  db: StrangersDb,
  input: AuthInput & { body?: unknown },
  now = Date.now(),
): Promise<{ id: number; body: string }> {
  await ensureStrangersTables(db);
  const body = cleanMessage(input.body);
  if (!body) throw new StrangersError("Message is empty.", 400, "empty");
  if (body.length > MAX_MESSAGE_CHARS) throw new StrangersError(`Messages are limited to ${MAX_MESSAGE_CHARS} characters.`, 400, "too_long");
  const me = await requireSession(db, input.sessionId, input.sessionToken);
  const room = await activeRoomFor(db, me);
  const [, ins] = await db.batch(
    [
      { sql: `UPDATE strangers_sessions SET typing_at = 0, last_seen_at = ? WHERE id = ?`, args: [now, me.id] },
      {
        sql: `INSERT INTO strangers_messages (room_id, sender_id, body, created_at) VALUES (?, ?, ?, ?) RETURNING id`,
        args: [room.id, me.id, body, now],
      },
    ],
    "write",
  );
  return { id: num(ins?.rows[0]?.id), body };
}

export async function sendSignal(
  db: StrangersDb,
  input: AuthInput & { kind?: unknown; payload?: unknown },
  now = Date.now(),
): Promise<{ id: number }> {
  await ensureStrangersTables(db);
  const kind = input.kind as SignalKind;
  if (!SIGNAL_KINDS.includes(kind)) throw new StrangersError("Bad signal.", 400, "bad_signal");
  const payload = JSON.stringify(input.payload ?? null);
  if (payload.length > MAX_SIGNAL_BYTES) throw new StrangersError("Signal too large.", 413, "too_large");
  const me = await requireSession(db, input.sessionId, input.sessionToken);
  const room = await activeRoomFor(db, me);
  if (room.mode !== "video") throw new StrangersError("Video is off in this chat.", 409, "not_video");
  const res = await db.execute({
    sql: `INSERT INTO strangers_signals (room_id, sender_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    args: [room.id, me.id, kind, payload, now],
  });
  return { id: num(res.rows[0]?.id) };
}

export async function setTyping(db: StrangersDb, input: AuthInput & { typing?: unknown }, now = Date.now()): Promise<void> {
  await ensureStrangersTables(db);
  const me = await requireSession(db, input.sessionId, input.sessionToken);
  await db.execute({
    sql: `UPDATE strangers_sessions SET typing_at = ?, last_seen_at = ? WHERE id = ?`,
    args: [input.typing === false ? 0 : now, now, me.id],
  });
}

/** Leave the queue, or end the current chat. Idempotent. */
export async function leave(db: StrangersDb, input: AuthInput, now = Date.now()): Promise<void> {
  await ensureStrangersTables(db);
  const me = await requireSession(db, input.sessionId, input.sessionToken);
  if (me.roomId && me.status === "matched") await closeRoom(db, me.roomId, me.id, now);
  await db.execute({
    sql: `UPDATE strangers_sessions SET status = 'idle', typing_at = 0, last_seen_at = ? WHERE id = ? AND status IN ('waiting', 'searching', 'matched')`,
    args: [now, me.id],
  });
}

/** Report the current (or just-ended) partner, close the room, never re-match the pair. */
export async function report(
  db: StrangersDb,
  input: AuthInput & { reason?: unknown },
  now = Date.now(),
): Promise<void> {
  await ensureStrangersTables(db);
  const me = await requireSession(db, input.sessionId, input.sessionToken);
  if (!me.roomId) throw new StrangersError("Nobody to report.", 409, "no_room");
  const room = await getRoom(db, me.roomId);
  if (!room || (room.userA !== me.id && room.userB !== me.id)) throw new StrangersError("Nobody to report.", 409, "no_room");
  const partnerId = room.userA === me.id ? room.userB : room.userA;
  const reason = cleanMessage(input.reason).slice(0, MAX_REPORT_REASON_CHARS) || null;
  await db.execute({
    sql: `INSERT INTO strangers_reports (room_id, reporter_id, reported_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: [room.id, me.id, partnerId, reason, now],
  });
  if (room.status === "active") await closeRoom(db, room.id, `report:${me.id}`, now);
}

