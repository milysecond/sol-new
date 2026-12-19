import { db } from "@/lib/db";

/** /testers submissions (Typeform-style tester form). */
export type TesterSubmission = {
  id: string;
  passkey_wallet: string;
  reward_wallet: string;
  email: string;
  x_handle: string;
  feedback: string;
  video_url: string | null;
  video_file_key: string | null;
  /** 1 = yes, 0 = no, NULL = not answered (older submissions / old clients). */
  can_tag_on_x: number | null;
  user_agent: string | null;
  created_at: string;
};

let ready: Promise<void> | null = null;
export function ensureTesterTables(): Promise<void> {
  ready ??= db
    .batch(
      [
        `CREATE TABLE IF NOT EXISTS tester_submissions (
          id TEXT PRIMARY KEY,
          passkey_wallet TEXT NOT NULL,
          reward_wallet TEXT NOT NULL,
          email TEXT NOT NULL,
          x_handle TEXT NOT NULL,
          feedback TEXT NOT NULL,
          video_url TEXT,
          video_file_key TEXT,
          user_agent TEXT,
          can_tag_on_x INTEGER,
          created_at TEXT DEFAULT (datetime('now'))
        )`,
        `CREATE INDEX IF NOT EXISTS idx_tester_submissions_email ON tester_submissions(email, created_at DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_tester_submissions_wallet ON tester_submissions(passkey_wallet, created_at DESC)`,
        `CREATE TABLE IF NOT EXISTS tester_videos (
          key TEXT PRIMARY KEY,
          content_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          created_at TEXT DEFAULT (datetime('now'))
        )`,
      ],
      "write",
    )
    .then(async () => {
      // Idempotent migration for tables created before can_tag_on_x existed.
      const cols = await db.execute("PRAGMA table_info(tester_submissions)");
      if (!cols.rows.some((r) => r.name === "can_tag_on_x")) {
        await db.execute("ALTER TABLE tester_submissions ADD COLUMN can_tag_on_x INTEGER").catch((e) => {
          if (!/duplicate column/i.test(String(e))) throw e;
        });
      }
    })
    .catch((e) => {
      ready = null;
      throw e;
    });
  return ready;
}

export async function insertTesterSubmission(s: Omit<TesterSubmission, "created_at">): Promise<void> {
  await ensureTesterTables();
  await db.execute({
    sql: `INSERT INTO tester_submissions
      (id, passkey_wallet, reward_wallet, email, x_handle, feedback, video_url, video_file_key, can_tag_on_x, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [s.id, s.passkey_wallet, s.reward_wallet, s.email, s.x_handle, s.feedback, s.video_url, s.video_file_key, s.can_tag_on_x ?? null, s.user_agent],
  });
}

/** Same email or passkey wallet already submitted in the last N hours. */
export async function recentTesterDuplicate(email: string, passkeyWallet: string, hours = 24): Promise<string | null> {
  await ensureTesterTables();
  const r = await db.execute({
    sql: `SELECT id FROM tester_submissions
          WHERE (email = ? OR passkey_wallet = ?) AND created_at >= datetime('now', ?)
          ORDER BY created_at DESC LIMIT 1`,
    args: [email, passkeyWallet, `-${Math.max(1, Math.floor(hours))} hours`],
  });
  const row = r.rows[0] as unknown as { id?: string } | undefined;
  return row?.id ?? null;
}

export async function listTesterSubmissions(limit = 200): Promise<TesterSubmission[]> {
  await ensureTesterTables();
  const r = await db.execute({
    sql: `SELECT * FROM tester_submissions ORDER BY created_at DESC LIMIT ?`,
    args: [Math.min(Math.max(1, limit), 1000)],
  });
  return r.rows as unknown as TesterSubmission[];
}

export async function saveTesterVideo(key: string, contentType: string, sizeBytes: number): Promise<void> {
  await ensureTesterTables();
  await db.execute({
    sql: `INSERT OR REPLACE INTO tester_videos (key, content_type, size_bytes) VALUES (?, ?, ?)`,
    args: [key, contentType, sizeBytes],
  });
}

export async function getTesterVideo(key: string): Promise<{ content_type: string; size_bytes: number } | null> {
  await ensureTesterTables();
  const r = await db.execute({ sql: `SELECT content_type, size_bytes FROM tester_videos WHERE key = ?`, args: [key] });
  return (r.rows[0] as unknown as { content_type: string; size_bytes: number }) ?? null;
}
