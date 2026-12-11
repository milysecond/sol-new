import { notifyEvent } from "@/lib/notify";
import { hitRateLimits } from "@/lib/rate-limit";

/** Telegram alert at most once per hour per kind (Turso-throttled, best effort). */
export async function alertOncePerHour(kind: string, title: string, fields: Record<string, string | number>): Promise<void> {
  try {
    const over = await hitRateLimits([{ key: `create:alert:${kind}`, limit: 1, windowSec: 3600 }]);
    if (over) return;
    await notifyEvent({ kind, emoji: "🪫", title, fields }, { skipGeo: true });
  } catch {
    /* alerts never block */
  }
}
