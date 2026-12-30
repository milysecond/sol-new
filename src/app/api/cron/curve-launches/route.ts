import { NextRequest, NextResponse } from "next/server";
import { reconcileCurveLaunches } from "@/lib/curve-launch-announce";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST/GET /api/cron/curve-launches — called by the Worker's scheduled handler.
 * Records and announces confirmed Curve launches built after the server-side
 * cutoff, including ones broadcast directly to the chain. Deduped by mint.
 */
async function handle(req: NextRequest) {
  const secret = process.env.RAFFLE_CRON_SECRET || process.env.CRON_SECRET || "";
  const auth = req.headers.get("authorization") || "";
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const summary = await reconcileCurveLaunches();
    if (summary.announced || summary.checked) console.log("[cron/curve-launches]", JSON.stringify(summary));
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("[cron/curve-launches] failed", e instanceof Error ? e.message : "error");
    return NextResponse.json({ ok: false, error: "reconcile failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
