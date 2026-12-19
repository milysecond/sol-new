import { db } from "@/lib/db";

/**
 * Fair launches directory (Turso `fair_launches`).
 * One row per confirmed Fair (Metaplex Genesis) launch created via POST /api/fair/launch.
 */
export type FairLaunchRecord = {
  mint: string;
  network: "mainnet" | "devnet";
  launchAccount: string;
  launchPoolBucket: string;
  raydiumBucket: string | null;
  creatorBucket: string | null;
  creatorWallet: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  startTime: number | null;
  endTime: number | null;
  createdAt: number;
};

export const FAIR_LAUNCHES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS fair_launches (
  mint TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  launch_account TEXT NOT NULL,
  launch_pool_bucket TEXT NOT NULL,
  raydium_bucket TEXT,
  creator_bucket TEXT,
  creator_wallet TEXT NOT NULL,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  image_url TEXT,
  start_time INTEGER,
  end_time INTEGER,
  created_at INTEGER NOT NULL
)`;

export const FAIR_LAUNCHES_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS idx_fair_launches_network_created ON fair_launches(network, created_at DESC)";

let tableReady: Promise<void> | null = null;

/** Idempotent, lazily-created schema (cheap on warm isolates). */
export function ensureFairLaunchesTable(): Promise<void> {
  tableReady ??= (async () => {
    await db.execute(FAIR_LAUNCHES_TABLE_SQL);
    await db.execute(FAIR_LAUNCHES_INDEX_SQL);
  })().catch((e) => {
    tableReady = null;
    throw e;
  });
  return tableReady;
}

/** Insert (or refresh) a confirmed Fair launch. Idempotent on mint. */
export async function upsertFairLaunch(r: Omit<FairLaunchRecord, "createdAt"> & { createdAt?: number }): Promise<void> {
  await ensureFairLaunchesTable();
  await db.execute({
    sql: `INSERT INTO fair_launches
      (mint, network, launch_account, launch_pool_bucket, raydium_bucket, creator_bucket,
       creator_wallet, name, symbol, image_url, start_time, end_time, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(mint) DO UPDATE SET
        network = excluded.network,
        launch_account = excluded.launch_account,
        launch_pool_bucket = excluded.launch_pool_bucket,
        raydium_bucket = COALESCE(excluded.raydium_bucket, fair_launches.raydium_bucket),
        creator_bucket = COALESCE(excluded.creator_bucket, fair_launches.creator_bucket),
        creator_wallet = excluded.creator_wallet,
        name = excluded.name,
        symbol = excluded.symbol,
        image_url = COALESCE(excluded.image_url, fair_launches.image_url),
        start_time = COALESCE(excluded.start_time, fair_launches.start_time),
        end_time = COALESCE(excluded.end_time, fair_launches.end_time)`,
    args: [
      r.mint,
      r.network,
      r.launchAccount,
      r.launchPoolBucket,
      r.raydiumBucket,
      r.creatorBucket,
      r.creatorWallet,
      r.name,
      r.symbol,
      r.imageUrl,
      r.startTime,
      r.endTime,
      r.createdAt ?? Math.floor(Date.now() / 1000),
    ],
  });
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function listFairLaunches(network: "mainnet" | "devnet", limit = 50): Promise<FairLaunchRecord[]> {
  await ensureFairLaunchesTable();
  const r = await db.execute({
    sql: `SELECT mint, network, launch_account, launch_pool_bucket, raydium_bucket, creator_bucket,
                 creator_wallet, name, symbol, image_url, start_time, end_time, created_at
          FROM fair_launches
          WHERE network = ?
          ORDER BY created_at DESC
          LIMIT ?`,
    args: [network, Math.min(Math.max(1, limit), 100)],
  });
  return r.rows.map((row) => ({
    mint: String(row.mint),
    network: row.network === "devnet" ? "devnet" : "mainnet",
    launchAccount: String(row.launch_account),
    launchPoolBucket: String(row.launch_pool_bucket),
    raydiumBucket: row.raydium_bucket ? String(row.raydium_bucket) : null,
    creatorBucket: row.creator_bucket ? String(row.creator_bucket) : null,
    creatorWallet: String(row.creator_wallet),
    name: String(row.name ?? ""),
    symbol: String(row.symbol ?? ""),
    imageUrl: row.image_url ? String(row.image_url) : null,
    startTime: num(row.start_time),
    endTime: num(row.end_time),
    createdAt: num(row.created_at) ?? 0,
  }));
}

/** Best-effort: read the token image from the off-chain metadata JSON URI. */
export async function fetchMetadataImage(uri: string): Promise<string | null> {
  const clean = uri.replace(/\0/g, "").trim();
  if (!/^https?:\/\//.test(clean)) return null;
  try {
    const res = await fetch(clean, { signal: AbortSignal.timeout(3_000), headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const j = (await res.json()) as { image?: unknown };
    return typeof j.image === "string" && /^https?:\/\//.test(j.image.trim()) ? j.image.trim().slice(0, 500) : null;
  } catch {
    return null;
  }
}
