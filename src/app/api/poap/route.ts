import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { db, initDb } from "@/lib/db";
import {
  DEFAULT_GEO_RADIUS_M,
  generatePoapCode,
  MAX_GEO_RADIUS_M,
  MIN_GEO_RADIUS_M,
  publicDrop,
  rowToDrop,
} from "@/lib/poap";
import { isSafeFetchUrl } from "@/lib/safe-fetch";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";

export const runtime = "nodejs";

/** POST — create drop. GET — list drops for issuer=? */
export async function GET(req: NextRequest) {
  try {
    await initDb();
    const issuer = req.nextUrl.searchParams.get("issuer")?.trim() || "";
    if (!issuer) {
      return NextResponse.json({ error: "issuer required" }, { status: 400 });
    }
    try {
      new PublicKey(issuer);
    } catch {
      return NextResponse.json({ error: "Invalid issuer" }, { status: 400 });
    }
    const rs = await db.execute({
      sql: `SELECT * FROM poap_drops WHERE issuer = ? ORDER BY created_at DESC LIMIT 50`,
      args: [issuer],
    });
    // Public endpoint: never return exact geo-lock centers (audit P2-H5).
    const drops = rs.rows.map((r) => publicDrop(rowToDrop(r as Record<string, unknown>)));
    return NextResponse.json({ ok: true, drops });
  } catch (e) {
    console.error("poap GET", e);
    return NextResponse.json({ error: "Failed to list drops" }, { status: 500 });
  }
}

/**
 * Create a drop. Audit P2-H5: the issuer must sign
 * sol.new:auth:v1:poap-create:new:<issuer>:<ts>, and creation is rate-limited
 * (Turso, fail closed).
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      auth?: unknown;
      title?: string;
      description?: string;
      imageUrl?: string;
      location?: string;
      issuer?: string;
      maxClaims?: number | null;
      startsAt?: string | null;
      endsAt?: string | null;
      geoLat?: number | null;
      geoLng?: number | null;
      geoRadiusM?: number | null;
      geoLock?: boolean;
    };

    const title = (body.title || "").trim().slice(0, 80);
    if (title.length < 2) {
      return NextResponse.json({ error: "Title required (min 2 chars)" }, { status: 400 });
    }
    const issuer = (body.issuer || "").trim();
    try {
      new PublicKey(issuer);
    } catch {
      return NextResponse.json({ error: "Valid issuer wallet required" }, { status: 400 });
    }
    const auth = verifyWalletAuth({
      action: "poap-create",
      resource: "new",
      proof: walletAuthFromRequest(req.headers, body),
      expectedWallet: issuer,
    });
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const ip = clientIpFrom(req.headers);
    const limited = await enforceRateLimits(
      [
        { key: `poap-create:ip:${ip}`, limit: 10, windowSec: 3600 },
        { key: `poap-create:wallet:${issuer}`, limit: 10, windowSec: 3600 },
      ],
      { failClosed: true },
    );
    if (limited) return limited;
    await initDb();

    const description = (body.description || "").trim().slice(0, 500) || null;
    const imageUrl = (body.imageUrl || "").trim().slice(0, 500) || null;
    if (imageUrl && !isSafeFetchUrl(imageUrl)) {
      return NextResponse.json({ error: "Image URL must be a public https link" }, { status: 400 });
    }
    const location = (body.location || "").trim().slice(0, 120) || null;
    let maxClaims: number | null = null;
    if (body.maxClaims != null && body.maxClaims !== undefined) {
      const n = Number(body.maxClaims);
      if (!Number.isFinite(n) || n < 1 || n > 100_000) {
        return NextResponse.json({ error: "maxClaims must be 1–100000" }, { status: 400 });
      }
      maxClaims = Math.floor(n);
    }

    let geoLat: number | null = null;
    let geoLng: number | null = null;
    let geoRadiusM: number | null = null;
    const wantGeo =
      body.geoLock === true ||
      (body.geoLat != null && body.geoLng != null && body.geoLat !== undefined);

    if (wantGeo) {
      const lat = Number(body.geoLat);
      const lng = Number(body.geoLng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return NextResponse.json(
          { error: "Geo-lock needs valid lat/lng (use your current location)" },
          { status: 400 }
        );
      }
      geoLat = lat;
      geoLng = lng;
      let r = body.geoRadiusM != null ? Number(body.geoRadiusM) : DEFAULT_GEO_RADIUS_M;
      if (!Number.isFinite(r)) r = DEFAULT_GEO_RADIUS_M;
      geoRadiusM = Math.min(MAX_GEO_RADIUS_M, Math.max(MIN_GEO_RADIUS_M, Math.floor(r)));
    }

    let code = generatePoapCode(8);
    for (let i = 0; i < 5; i++) {
      const exists = await db.execute({
        sql: `SELECT 1 FROM poap_drops WHERE code = ? LIMIT 1`,
        args: [code],
      });
      if (!exists.rows.length) break;
      code = generatePoapCode(8);
    }

    await db.execute({
      sql: `INSERT INTO poap_drops
        (code, title, description, image_url, location, issuer, max_claims, starts_at, ends_at, geo_lat, geo_lng, geo_radius_m)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        code,
        title,
        description,
        imageUrl,
        location,
        issuer,
        maxClaims,
        body.startsAt || null,
        body.endsAt || null,
        geoLat,
        geoLng,
        geoRadiusM,
      ],
    });

    const drop = publicDrop(rowToDrop({
      code,
      title,
      description,
      image_url: imageUrl,
      location,
      issuer,
      max_claims: maxClaims,
      claim_count: 0,
      starts_at: body.startsAt || null,
      ends_at: body.endsAt || null,
      geo_lat: geoLat,
      geo_lng: geoLng,
      geo_radius_m: geoRadiusM,
      created_at: new Date().toISOString(),
    }));

    return NextResponse.json({ ok: true, drop, url: `https://sol.new/poap/${code}` });
  } catch (e) {
    console.error("poap POST", e);
    return NextResponse.json({ error: "Failed to create drop" }, { status: 500 });
  }
}
