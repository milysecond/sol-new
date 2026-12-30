/**
 * Announce confirmed Curve launches from the server.
 *
 * Used by the cron reconciliation (/api/cron/curve-launches), by the browser
 * callback (POST /api/token) and by WhatsApp launches. Deduped by mint via
 * launch_announcements.
 */
import { PublicKey } from "@solana/web3.js";
import { mainnetFailoverConnection } from "@/lib/rpc-server";
import { notifyEvent, notifyTokenLaunch } from "@/lib/notify";
import {
  claimLaunchAnnouncement,
  curveAnnounceCutoff,
  finishLaunchAnnouncement,
  getCurveLaunchRecord,
  listUnannouncedCurveLaunches,
  markLaunchAnnouncedElsewhere,
  saveTokenOnce,
  tokenRowExists,
  type CurveLaunchRecord,
} from "@/lib/curve-launch-records";

export type AnnounceOutcome = "announced" | "duplicate" | "not_landed" | "before_cutoff" | "unknown";

/** Send channel post (with image), log-group message and launch push. Never throws. */
export async function announceCurveLaunch(rec: CurveLaunchRecord, source: string): Promise<AnnounceOutcome> {
  const claimed = await claimLaunchAnnouncement(rec.mint, source);
  if (!claimed) return "duplicate";

  await saveTokenOnce({
    wallet: rec.wallet,
    name: rec.name,
    symbol: rec.symbol,
    description: rec.description,
    imageUrl: rec.imageUrl,
    metadataUri: rec.metadataUri,
    mint: rec.mint,
    network: "mainnet",
  }).catch((e) => console.error("[curve-announce] token save failed", rec.mint, e instanceof Error ? e.message : "error"));

  let channelOk = false;
  let logOk = false;
  const errors: string[] = [];
  try {
    channelOk = await notifyTokenLaunch({
      name: rec.name,
      symbol: rec.symbol,
      description: rec.description,
      imageUrl: rec.imageUrl,
      metadataUri: rec.metadataUri,
      mintAddress: rec.mint,
      network: "mainnet",
      launchType: "curve",
    });
    if (!channelOk) errors.push("channel post failed");
  } catch (e) {
    errors.push("channel: " + (e instanceof Error ? e.message : String(e)));
  }
  try {
    logOk = await notifyEvent(
      {
        kind: "token_launch",
        emoji: "🟢",
        title: "Token launched · Curve (live)",
        fields: {
          name: rec.name,
          symbol: rec.symbol,
          mint: rec.mint,
          wallet: rec.wallet,
          network: "mainnet",
          type: "Curve",
          via: rec.source === "whatsapp" ? "whatsapp" : source,
        },
      },
      { skipGeo: true },
    );
    if (!logOk) errors.push("log post failed");
  } catch (e) {
    errors.push("log: " + (e instanceof Error ? e.message : String(e)));
  }
  if (errors.length) console.error("[curve-announce] notification problem", rec.mint, errors.join("; "));
  await finishLaunchAnnouncement(rec.mint, { channelOk, logOk, error: errors.join("; ") || null }).catch(() => {});
  return "announced";
}

type LandedCheck = "landed" | "failed" | "unknown";

async function checkLanded(records: CurveLaunchRecord[]): Promise<Map<string, LandedCheck>> {
  const out = new Map<string, LandedCheck>();
  if (!records.length) return out;
  const conn = mainnetFailoverConnection();
  const withSig = records.filter((r) => r.signature);
  const noSig = records.filter((r) => !r.signature);

  if (withSig.length) {
    try {
      const st = await conn.getSignatureStatuses(
        withSig.map((r) => r.signature!),
        { searchTransactionHistory: true },
      );
      withSig.forEach((r, i) => {
        const s = st.value[i];
        if (s && s.err) out.set(r.mint, "failed");
        else if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) out.set(r.mint, "landed");
        else out.set(r.mint, "unknown");
      });
    } catch {
      withSig.forEach((r) => out.set(r.mint, "unknown"));
    }
  }
  // Self-funded builds have no server signature: the mint account existing means it landed.
  if (noSig.length) {
    try {
      const infos = await conn.getMultipleAccountsInfo(
        noSig.map((r) => new PublicKey(r.mint)),
        "confirmed",
      );
      noSig.forEach((r, i) => out.set(r.mint, infos[i] ? "landed" : "unknown"));
    } catch {
      noSig.forEach((r) => out.set(r.mint, "unknown"));
    }
  }
  return out;
}

/** Announce one mint if it is a post-cutoff Curve launch that landed. */
export async function announceCurveMintIfLanded(mint: string, source: string): Promise<AnnounceOutcome> {
  const rec = await getCurveLaunchRecord(mint);
  if (!rec) return "unknown";
  const cutoff = await curveAnnounceCutoff();
  if (rec.builtAt < cutoff) return "before_cutoff";
  const landed = (await checkLanded([rec])).get(mint);
  if (landed !== "landed") return "not_landed";
  return announceCurveLaunch(rec, source);
}

export interface ReconcileSummary {
  cutoff: number;
  checked: number;
  announced: number;
  duplicates: number;
  pending: number;
  failed: number;
}

/** Cron entry: find post-cutoff Curve launches that landed and announce them once. */
export async function reconcileCurveLaunches(): Promise<ReconcileSummary> {
  const cutoff = await curveAnnounceCutoff();
  const records = await listUnannouncedCurveLaunches(cutoff, 40);
  const summary: ReconcileSummary = { cutoff, checked: records.length, announced: 0, duplicates: 0, pending: 0, failed: 0 };
  const now = Math.floor(Date.now() / 1000);
  if (!records.length) return summary;
  const landed = await checkLanded(records);
  for (const rec of records) {
    const state = landed.get(rec.mint);
    if (state === "failed") {
      await markLaunchAnnouncedElsewhere(rec.mint, "failed").catch(() => {});
      summary.failed++;
      continue;
    }
    if (state !== "landed") {
      // Blockhashes expire within ~2 minutes; a build still not landed after
      // 30 minutes never will. Close it so stale rows can't crowd out new ones.
      if (now - rec.builtAt > 30 * 60) {
        await markLaunchAnnouncedElsewhere(rec.mint, "expired").catch(() => {});
        summary.failed++;
      } else {
        summary.pending++;
      }
      continue;
    }
    // A tokens row without a ledger entry means the legacy browser path already
    // announced it (only possible for launches built before this shipped).
    if (rec.builtAt < cutoff) continue;
    const outcome = await announceCurveLaunch(rec, "cron");
    if (outcome === "announced") summary.announced++;
    else summary.duplicates++;
  }
  return summary;
}

/**
 * Browser callback for a Curve mint. Returns true when the server owns the
 * announcement for this mint (post-cutoff record exists), so /api/token must
 * not send its own notifications.
 */
export async function handleBrowserCurveCallback(mint: string): Promise<boolean> {
  const rec = await getCurveLaunchRecord(mint);
  if (!rec) {
    // Not a server-recorded Curve launch. If the tokens row already exists,
    // this is a repeat callback: don't post twice.
    return false;
  }
  const cutoff = await curveAnnounceCutoff();
  if (rec.builtAt < cutoff) {
    // Built before this shipped: keep legacy behaviour, but remember it.
    if (await tokenRowExists(mint)) return true;
    await markLaunchAnnouncedElsewhere(mint, "browser-legacy");
    return false;
  }
  const landed = (await checkLanded([rec])).get(mint);
  if (landed === "landed") await announceCurveLaunch(rec, "browser");
  // Not landed yet: the cron announces it once it lands.
  return true;
}
