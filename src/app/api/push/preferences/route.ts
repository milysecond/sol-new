import { NextRequest, NextResponse } from "next/server";
import { getPushSubscription, initDb, updatePushSubscriptionTopics } from "@/lib/db";
import { redactRpcError } from "@/lib/redact-error";
import { enforceRateLimits, ipRule } from "@/lib/rate-limit";
import {
  DEFAULT_TOPICS,
  isAllowedPushEndpoint,
  isApnsToken,
  setTopicEnabled,
  topicList,
  topicsInclude,
} from "@/lib/push-endpoint";

export const dynamic = "force-dynamic";

/**
 * Per-device notification topic preferences (Web Push + iOS APNs).
 *
 * Keyed by the device's Web Push endpoint or APNs device token, which is the
 * capability only that device knows (same model as subscribe/unsubscribe).
 * Launch alerts are ON by default ("tx,launch").
 */

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

function validEndpoint(endpoint: unknown): endpoint is string {
  return isAllowedPushEndpoint(endpoint) || isApnsToken(endpoint);
}

function prefsResponse(subscribed: boolean, topics: string) {
  return NextResponse.json(
    {
      subscribed,
      topics: topicList(topics),
      launch: topicsInclude(topics, "launch"),
      tx: topicsInclude(topics, "tx"),
    },
    NO_STORE,
  );
}

/** GET /api/push/preferences?endpoint=<endpoint|apns token> */
export async function GET(req: NextRequest) {
  const limited = await enforceRateLimits([ipRule(req.headers, "push-prefs", 120, 3600)]);
  if (limited) return limited;
  try {
    const endpoint = req.nextUrl.searchParams.get("endpoint");
    if (!validEndpoint(endpoint)) {
      return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
    }
    await initDb();
    const row = await getPushSubscription(endpoint);
    if (!row) return prefsResponse(false, DEFAULT_TOPICS);
    return prefsResponse(true, row.topics ?? DEFAULT_TOPICS);
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}

/**
 * PATCH /api/push/preferences
 * Body: { endpoint, launch: boolean }            — toggle "New token launches"
 *   or: { endpoint, topic: string, enabled: boolean }
 * Other topics on the device (e.g. "tx") are preserved.
 */
export async function PATCH(req: NextRequest) {
  const limited = await enforceRateLimits([ipRule(req.headers, "push-prefs-w", 60, 3600)]);
  if (limited) return limited;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      endpoint?: unknown;
      launch?: unknown;
      topic?: unknown;
      enabled?: unknown;
    };
    if (!validEndpoint(body.endpoint)) {
      return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
    }
    let topic: string;
    let enabled: boolean;
    if (typeof body.launch === "boolean") {
      topic = "launch";
      enabled = body.launch;
    } else if (
      typeof body.topic === "string" &&
      /^[a-z0-9_-]{1,32}$/.test(body.topic) &&
      typeof body.enabled === "boolean"
    ) {
      topic = body.topic;
      enabled = body.enabled;
    } else {
      return NextResponse.json({ error: "Missing launch boolean" }, { status: 400 });
    }

    await initDb();
    const row = await getPushSubscription(body.endpoint);
    if (!row) {
      // Not subscribed on the server yet; the client keeps the choice locally
      // and sends it as topics when it subscribes.
      return NextResponse.json(
        { subscribed: false, topics: topicList(setTopicEnabled(null, topic, enabled)), launch: topic === "launch" ? enabled : true },
        { status: 404, ...NO_STORE },
      );
    }
    const next = setTopicEnabled(row.topics ?? DEFAULT_TOPICS, topic, enabled);
    await updatePushSubscriptionTopics(body.endpoint, next);
    return prefsResponse(true, next);
  } catch (e) {
    return NextResponse.json({ error: redactRpcError(e) }, { status: 500 });
  }
}
