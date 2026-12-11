import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import crypto from "crypto";
import { db, initDb, saveMetadata } from "@/lib/db";
import {
  canonicalSiteOrigin,
  checkGeoLock,
  isGeoLocked,
  isPoapOpen,
  publicDrop,
  publicGeoSummary,
  rowToDrop,
  type PoapDrop,
} from "@/lib/poap";
import { finishPoapMint, lockPoapMint, releasePoapMint, reservePoapClaim } from "@/lib/poap-claims";
import { safeFetchBytes } from "@/lib/safe-fetch";
import { clientIpFrom, enforceRateLimits } from "@/lib/rate-limit";
import { verifyWalletAuth, walletAuthFromRequest } from "@/lib/wallet-auth";
import { mintCompressedNft } from "@/lib/mint-cnft";
import { notifyEvent } from "@/lib/notify";
import { poapBadgeDataUri, shortWalletTag } from "@/lib/poap-badge";
import { redactRpcError } from "@/lib/redact-error";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ code: string }> };

const POAP_IMAGE_MAX_BYTES = 48_000;

/**
 * Build NFT image as on-chain data URI (SVG badge).
 * Optionally embeds a small remote drop image inside the SVG.
 */
async function buildOnchainImage(
  drop: PoapDrop,
  wallet: string,
  claimedAt: string
): Promise<{ imageDataUri: string; mime: string }> {
  // Pure SVG badge — always works, no external dependency
  const badge = poapBadgeDataUri({
    title: drop.title,
    code: drop.code,
    location: drop.location,
    claimedAt,
    walletTag: shortWalletTag(wallet),
    geoLocked: isGeoLocked(drop),
  });

  // If issuer set an image URL and it's a small raster, try to embed into a richer SVG
  if (drop.imageUrl && /^https:\/\//i.test(drop.imageUrl)) {
    try {
      // SSRF-safe (audit P2-H5): public https hosts only, redirects re-checked, size-capped.
      const r = await safeFetchBytes(drop.imageUrl, {
        maxBytes: POAP_IMAGE_MAX_BYTES,
        timeoutMs: 8_000,
        accept: "image/png,image/jpeg,image/webp,image/gif",
      });
      if (r) {
        const ct = r.contentType;
        const buf = Buffer.from(r.bytes);
        // Keep embedded raster small so metadata stays wallet-friendly
        if (
          buf.length > 0 &&
          buf.length <= 48_000 &&
          (ct === "image/png" || ct === "image/jpeg" || ct === "image/webp" || ct === "image/gif")
        ) {
          const b64 = buf.toString("base64");
          const href = `data:${ct};base64,${b64}`;
          const title = (drop.title || "POAP").slice(0, 28);
          const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="400" height="400" viewBox="0 0 400 400">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#7c3aed"/><stop offset="100%" stop-color="#db2777"/>
    </linearGradient>
    <clipPath id="c"><rect x="28" y="28" width="344" height="280" rx="28"/></clipPath>
  </defs>
  <rect width="400" height="400" rx="48" fill="url(#g)"/>
  <image href="${href}" xlink:href="${href}" x="28" y="28" width="344" height="280" preserveAspectRatio="xMidYMid slice" clip-path="url(#c)"/>
  <rect x="28" y="28" width="344" height="280" rx="28" fill="none" stroke="#fff" stroke-opacity="0.35"/>
  <text x="200" y="348" text-anchor="middle" fill="#fff" font-family="ui-sans-serif,system-ui,sans-serif" font-size="20" font-weight="700">${title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")}</text>
  <text x="200" y="372" text-anchor="middle" fill="#fff" fill-opacity="0.7" font-family="ui-monospace,monospace" font-size="12">${drop.code.toUpperCase()} · sol.new</text>
</svg>`;
          return {
            imageDataUri: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
            mime: "image/svg+xml",
          };
        }
      }
    } catch {
      /* fall through to badge */
    }
  }

  return { imageDataUri: badge, mime: "image/svg+xml" };
}

async function mintPoapCnft(
  drop: PoapDrop,
  wallet: string
): Promise<{
  assetId: string;
  signature: string;
  metadataUri: string;
  imageDataUri: string;
}> {
  // Canonical origin only — never x-forwarded-host (audit P2-H5).
  const origin = canonicalSiteOrigin();
  const claimedAt = new Date().toISOString();
  const { imageDataUri, mime } = await buildOnchainImage(drop, wallet, claimedAt);

  const attributes = [
    { trait_type: "Drop", value: drop.code },
    { trait_type: "Issuer", value: drop.issuer },
    { trait_type: "Claimed", value: claimedAt.slice(0, 10) },
    { trait_type: "Image", value: "on-chain SVG" },
  ];
  if (drop.location) attributes.push({ trait_type: "Location", value: drop.location });
  if (isGeoLocked(drop)) attributes.push({ trait_type: "Geo-locked", value: "yes" });

  const description = (
    drop.description ||
    `Proof of attendance · ${drop.title} · sol.new/poap/${drop.code}`
  ).slice(0, 800);

  // Metadata JSON with image as data URI — image lives in the metadata blob (no host dependency)
  const metaBody = {
    name: drop.title.slice(0, 32),
    symbol: "POAP",
    description,
    image: imageDataUri,
    animation_url: imageDataUri,
    external_url: `${origin}/poap/${drop.code}`,
    attributes,
    properties: {
      category: "image",
      files: [{ uri: imageDataUri, type: mime }],
    },
    collection: { name: "sol.new POAP", family: "sol.new" },
    creator: drop.issuer,
  };

  const id = crypto.randomBytes(8).toString("hex");
  await saveMetadata(id, JSON.stringify(metaBody), wallet);
  const metadataUri = `${origin}/metadata/${id}.json`;

  // Mint: prefer image data URI; some RPCs reject data: in imageUrl — fall back
  let mint: { assetId: string; signature: string };
  try {
    mint = await mintCompressedNft({
      owner: wallet,
      name: drop.title.slice(0, 32),
      symbol: "POAP",
      uri: metadataUri,
      imageUrl: imageDataUri,
      description,
      network: "mainnet",
      externalUrl: metaBody.external_url,
      attributes,
    });
  } catch (e1) {
    console.warn("poap mint with imageUrl failed, retry uri-only", e1);
    mint = await mintCompressedNft({
      owner: wallet,
      name: drop.title.slice(0, 32),
      symbol: "POAP",
      uri: metadataUri,
      description,
      network: "mainnet",
      externalUrl: metaBody.external_url,
      attributes,
    });
  }

  return { ...mint, metadataUri, imageDataUri };
}

export async function GET(req: NextRequest, ctx: Ctx) {
  try {
    await initDb();
    const { code: raw } = await ctx.params;
    const code = (raw || "").trim().toLowerCase();
    if (!/^[a-z0-9]{4,16}$/.test(code)) {
      return NextResponse.json({ error: "Invalid code" }, { status: 400 });
    }
    const rs = await db.execute({
      sql: `SELECT * FROM poap_drops WHERE code = ? LIMIT 1`,
      args: [code],
    });
    if (!rs.rows.length) {
      return NextResponse.json({ error: "Drop not found" }, { status: 404 });
    }
    const drop = rowToDrop(rs.rows[0] as Record<string, unknown>);
    const status = isPoapOpen(drop);

    // optional wallet= to return claim status + asset
    const wallet = req.nextUrl.searchParams.get("wallet")?.trim() || "";
    let claim: {
      claimedAt: string;
      assetId: string | null;
      mintSignature: string | null;
      metadataUri: string | null;
    } | null = null;
    if (wallet) {
      try {
        new PublicKey(wallet);
        const cr = await db.execute({
          sql: `SELECT claimed_at, asset_id, mint_signature, metadata_uri
                FROM poap_claims WHERE drop_code = ? AND wallet = ? LIMIT 1`,
          args: [code, wallet],
        });
        if (cr.rows.length) {
          const row = cr.rows[0] as unknown as Record<string, unknown>;
          claim = {
            claimedAt: String(row.claimed_at ?? ""),
            assetId: row.asset_id != null ? String(row.asset_id) : null,
            mintSignature: row.mint_signature != null ? String(row.mint_signature) : null,
            metadataUri: row.metadata_uri != null ? String(row.metadata_uri) : null,
          };
        }
      } catch {
        /* ignore bad wallet */
      }
    }

    return NextResponse.json({
      ok: true,
      drop: publicDrop(drop),
      ...status,
      ...publicGeoSummary(drop),
      onchain: true,
      claim,
    });
  } catch (e) {
    console.error("poap/[code] GET", e);
    return NextResponse.json({ error: "Failed to load drop" }, { status: 500 });
  }
}

/**
 * Claim drop → mint compressed NFT to wallet.
 * Audit P2-H5: recipient must sign sol.new:auth:v1:poap-claim:<code>:<wallet>:<ts>,
 * Turso rate limits (fail closed), and the claim slot is reserved atomically
 * in the DB BEFORE minting.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { code: raw } = await ctx.params;
    const code = (raw || "").trim().toLowerCase();
    if (!/^[a-z0-9]{4,16}$/.test(code)) {
      return NextResponse.json({ error: "Invalid code" }, { status: 400 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      wallet?: string;
      lat?: number;
      lng?: number;
      accuracyM?: number;
      auth?: unknown;
    };
    const wallet = (body.wallet || "").trim();
    try {
      new PublicKey(wallet);
    } catch {
      return NextResponse.json({ error: "Valid wallet required" }, { status: 400 });
    }

    const auth = verifyWalletAuth({
      action: "poap-claim",
      resource: code,
      proof: walletAuthFromRequest(req.headers, body),
      expectedWallet: wallet,
    });
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const ip = clientIpFrom(req.headers);
    const limited = await enforceRateLimits(
      [
        { key: `poap-claim:ip:${ip}`, limit: 20, windowSec: 60 },
        { key: `poap-claim:ip-hour:${ip}`, limit: 120, windowSec: 3600 },
        { key: `poap-claim:wallet:${wallet}`, limit: 10, windowSec: 60 },
      ],
      { failClosed: true },
    );
    if (limited) return limited;

    await initDb();
    const rs = await db.execute({
      sql: `SELECT * FROM poap_drops WHERE code = ? LIMIT 1`,
      args: [code],
    });
    if (!rs.rows.length) {
      return NextResponse.json({ error: "Drop not found" }, { status: 404 });
    }
    const drop = rowToDrop(rs.rows[0] as Record<string, unknown>);

    // already claimed?
    const existing = await db.execute({
      sql: `SELECT claimed_at, asset_id, mint_signature, metadata_uri
            FROM poap_claims WHERE drop_code = ? AND wallet = ? LIMIT 1`,
      args: [code, wallet],
    });
    if (existing.rows.length) {
      return finishExisting(drop, code, wallet, existing.rows[0] as unknown as Record<string, unknown>);
    }

    const status = isPoapOpen(drop);
    if (!status.open) {
      return NextResponse.json({ error: status.reason || "Drop closed" }, { status: 400 });
    }

    let claimLat: number | null = null;
    let claimLng: number | null = null;
    let claimAcc: number | null = null;

    if (isGeoLocked(drop)) {
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      const acc = body.accuracyM != null ? Number(body.accuracyM) : null;
      const geo = checkGeoLock(drop, lat, lng, acc);
      if (!geo.ok) {
        return NextResponse.json(
          {
            error: geo.reason,
            geoLocked: true,
            requiredRadiusM: drop.geoRadiusM,
          },
          { status: 403 }
        );
      }
      claimLat = lat;
      claimLng = lng;
      claimAcc = acc != null && Number.isFinite(acc) ? acc : null;
    } else if (body.lat != null && body.lng != null) {
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        claimLat = lat;
        claimLng = lng;
      }
    }

    // Atomic reservation BEFORE minting (enforces max_claims + one per wallet).
    const reserved = await reservePoapClaim(db, {
      code,
      wallet,
      lat: claimLat,
      lng: claimLng,
      accuracyM: claimAcc,
    });
    if (reserved === "full") {
      return NextResponse.json({ error: "Fully claimed" }, { status: 409 });
    }
    if (reserved === "missing") {
      return NextResponse.json({ error: "Drop not found" }, { status: 404 });
    }
    if (reserved === "already") {
      return NextResponse.json({ ok: true, already: true, drop: publicDrop(drop), onchain: false, pending: true });
    }

    let assetId: string | null = null;
    let mintSignature: string | null = null;
    let metadataUri: string | null = null;
    let mintError: string | null = null;
    try {
      const minted = await mintPoapCnft(drop, wallet);
      assetId = minted.assetId;
      mintSignature = minted.signature;
      metadataUri = minted.metadataUri;
      await finishPoapMint(db, code, wallet, { assetId, signature: mintSignature, metadataUri });
    } catch (e) {
      mintError = redactRpcError(e);
      console.error("poap mint", mintError);
      // Attendance stays recorded; lock released so the user can retry.
      await releasePoapMint(db, code, wallet).catch(() => {});
    }

    const updated = await db.execute({
      sql: `SELECT * FROM poap_drops WHERE code = ? LIMIT 1`,
      args: [code],
    });
    const next = rowToDrop(updated.rows[0] as Record<string, unknown>);

    if (assetId) {
      notifyEvent({
        kind: "poap_mint",
        emoji: "🎖️",
        title: "POAP minted on-chain",
        fields: {
          code,
          title: drop.title,
          wallet,
          assetId,
          signature: mintSignature,
        },
      }, { req });
    }

    return NextResponse.json({
      ok: true,
      already: false,
      drop: publicDrop(next),
      claimedAt: new Date().toISOString(),
      assetId,
      mintSignature,
      metadataUri,
      onchain: Boolean(assetId),
      ...(mintError && !assetId
        ? { mintError: "On-chain mint delayed — open this page again to finish minting" }
        : {}),
    });
  } catch (e) {
    console.error("poap/[code] POST", e);
    return NextResponse.json({ error: "Claim failed" }, { status: 500 });
  }
}

/** Existing claim: retry the on-chain mint only if we win the mint lock. */
async function finishExisting(
  drop: PoapDrop,
  code: string,
  wallet: string,
  row: Record<string, unknown>,
) {
  let assetId = row.asset_id != null ? String(row.asset_id) : null;
  let mintSignature = row.mint_signature != null ? String(row.mint_signature) : null;
  let metadataUri = row.metadata_uri != null ? String(row.metadata_uri) : null;

  if (!assetId && (await lockPoapMint(db, code, wallet))) {
    try {
      const minted = await mintPoapCnft(drop, wallet);
      assetId = minted.assetId;
      mintSignature = minted.signature;
      metadataUri = minted.metadataUri;
      await finishPoapMint(db, code, wallet, { assetId, signature: mintSignature, metadataUri });
    } catch (e) {
      console.error("poap remint", redactRpcError(e));
      await releasePoapMint(db, code, wallet).catch(() => {});
    }
  }

  return NextResponse.json({
    ok: true,
    already: true,
    drop: publicDrop(drop),
    claimedAt: String(row.claimed_at ?? ""),
    assetId,
    mintSignature,
    metadataUri,
    onchain: Boolean(assetId),
  });
}
