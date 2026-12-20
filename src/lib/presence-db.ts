import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import {
  PRESENCE_ACTIVE_MS,
  PRESENCE_ARRIVAL_MIN_DWELL_MS,
  PRESENCE_ARRIVAL_MS,
  PRESENCE_MAX_ARRIVALS,
  PRESENCE_TOP_LOCATIONS,
  locationLabel,
  type PresenceSnapshot,
} from "@/lib/presence";

export const LIVE_PRESENCE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS live_presence (
  session_id TEXT PRIMARY KEY,
  country TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  first_seen_ms INTEGER NOT NULL,
  last_seen_ms INTEGER NOT NULL,
  bot INTEGER NOT NULL DEFAULT 0
)`;

export const LIVE_PRESENCE_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS idx_live_presence_last_seen ON live_presence(last_seen_ms)";

let tableReady: Promise<void> | null = null;

export function ensureLivePresenceTable(): Promise<void> {
  tableReady ??= (async () => {
    await db.execute(LIVE_PRESENCE_TABLE_SQL);
    await db.execute(LIVE_PRESENCE_INDEX_SQL);
    const cols = await db.execute("PRAGMA table_info(live_presence)");
    if (!cols.rows.some((r) => r.name === "bot")) {
      await db.execute("ALTER TABLE live_presence ADD COLUMN bot INTEGER NOT NULL DEFAULT 0").catch((e) => {
        if (!/duplicate column/i.test(String(e))) throw e;
      });
    }
  })().catch((e) => {
    tableReady = null;
    throw e;
  });
  return tableReady;
}

/** Short, non-reversible id so raw session ids never leave the server. */
export function presencePublicId(sessionId: string): string {
  return createHash("sha256").update(`presence|${sessionId}`).digest("hex").slice(0, 12);
}

export async function touchPresence(
  sessionId: string,
  country: string,
  city: string,
  now = Date.now(),
  bot = false,
): Promise<void> {
  await ensureLivePresenceTable();
  await db.execute({
    sql: `INSERT INTO live_presence (session_id, country, city, first_seen_ms, last_seen_ms, bot)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(session_id) DO UPDATE SET
            last_seen_ms = excluded.last_seen_ms,
            bot = MAX(live_presence.bot, excluded.bot),
            country = CASE WHEN live_presence.country = '' THEN excluded.country ELSE live_presence.country END,
            city = CASE WHEN live_presence.city = '' THEN excluded.city ELSE live_presence.city END`,
    args: [sessionId, country, city, now, now, bot ? 1 : 0],
  });
}

export async function removePresence(sessionId: string): Promise<void> {
  await ensureLivePresenceTable();
  await db.execute({ sql: "DELETE FROM live_presence WHERE session_id = ?", args: [sessionId] });
}

export async function prunePresence(now = Date.now()): Promise<void> {
  await db.execute({
    sql: "DELETE FROM live_presence WHERE last_seen_ms < ?",
    args: [now - PRESENCE_ACTIVE_MS],
  });
}

export async function presenceSnapshot(now = Date.now()): Promise<PresenceSnapshot> {
  await ensureLivePresenceTable();
  const activeSince = now - PRESENCE_ACTIVE_MS;
  const [rows, locs, arrivals] = await Promise.all([
    db.execute({ sql: "SELECT COUNT(*) AS n FROM live_presence WHERE last_seen_ms >= ?", args: [activeSince] }),
    db.execute({
      sql: `SELECT country, city, COUNT(*) AS n FROM live_presence
            WHERE last_seen_ms >= ?
            GROUP BY country, city
            ORDER BY n DESC, country ASC, city ASC
            LIMIT ?`,
      args: [activeSince, PRESENCE_TOP_LOCATIONS],
    }),
    db.execute({
      sql: `SELECT session_id, country, city, first_seen_ms FROM live_presence
            WHERE last_seen_ms >= ? AND first_seen_ms >= ?
              AND bot = 0
              AND last_seen_ms - first_seen_ms >= ?
            ORDER BY first_seen_ms DESC
            LIMIT ?`,
      args: [activeSince, now - PRESENCE_ARRIVAL_MS, PRESENCE_ARRIVAL_MIN_DWELL_MS, PRESENCE_MAX_ARRIVALS],
    }),
  ]);
  return {
    count: Number(rows.rows[0]?.n ?? 0),
    locations: locs.rows.map((r) => {
      const country = String(r.country ?? "");
      const city = String(r.city ?? "");
      return { country, city, count: Number(r.n ?? 0), label: locationLabel(country, city) };
    }),
    arrivals: arrivals.rows.map((r) => {
      const country = String(r.country ?? "");
      const city = String(r.city ?? "");
      return {
        id: presencePublicId(String(r.session_id)),
        country,
        city,
        label: locationLabel(country, city),
        at: Number(r.first_seen_ms ?? 0),
      };
    }),
  };
}
