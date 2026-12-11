import { NextRequest, NextResponse } from "next/server";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import { consumeOnce, initDb, getTokenByMint, getMetadata, updateMetadata } from "@/lib/db";
import { metadataUpdateMessage, validateMetadataUpdates } from "@/lib/metadata-update";
import { clientIpFrom, enforceRateLimits, ipRule } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { redactRpcError } from "@/lib/redact-error";

const MAX_AGE_MS = 5 * 60 * 1000;

// Reads the current metadata JSON for this token straight from Turso so the
// edit page doesn't need to hit the public /metadata/{id}.json URL (which can
// fail if the stored URI is unreachable from the browser, e.g. mismatched
// host between dev and prod).
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ mint: string }> }
) {
  try {
    const { mint } = await ctx.params;
    await initDb();
    const tokenRow = await getTokenByMint(mint);
    if (!tokenRow) return NextResponse.json({ error: "Token not found" }, { status: 404 });
    const token = tokenRow as unknown as { wallet: string; metadata_uri: string | null };
    if (!token.metadata_uri) {
      return NextResponse.json({ wallet: token.wallet, metadata: null });
    }
    const idMatch = token.metadata_uri.match(/\/metadata\/([a-f0-9]{16})\.json$/);
    if (!idMatch) {
      return NextResponse.json({ wallet: token.wallet, metadata: null, hostedExternally: true });
    }
    const raw = await getMetadata(idMatch[1]);
    return NextResponse.json({
      wallet: token.wallet,
      metadata: raw ? JSON.parse(raw) : null,
    });
  } catch (e) {
    console.error("[token/metadata] error:", redactRpcError(e));
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ mint: string }> }
) {
  const ip = clientIpFrom(req.headers);
  const limited = await enforceRateLimits([ipRule(req.headers, "token-meta-edit", 20, 3600)]);
  if (limited) return limited;
  try {
    const { mint } = await ctx.params;
    const body = await req.json();
    const { signer, signature, nonce, updates } = body as {
      signer?: string;
      signature?: string;
      nonce?: number;
      updates?: Record<string, unknown>;
    };

    if (
      typeof signer !== "string" || typeof signature !== "string" || typeof nonce !== "number" ||
      !Number.isSafeInteger(nonce) || !updates || typeof updates !== "object" || Array.isArray(updates) ||
      signer.length > 64 || signature.length > 128
    ) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }
    if (Math.abs(Date.now() - nonce) > MAX_AGE_MS) {
      return NextResponse.json({ error: "Signature expired — try again" }, { status: 400 });
    }

    await initDb();
    const tokenRow = await getTokenByMint(mint);
    if (!tokenRow) return NextResponse.json({ error: "Token not found" }, { status: 404 });
    const token = tokenRow as unknown as { wallet: string; metadata_uri: string | null };

    if (token.wallet !== signer) {
      return NextResponse.json({ error: "Only the creator wallet can edit this token" }, { status: 403 });
    }

    // v2 message binds a hash of `updates` (audit M-6). Legacy unbound
    // signatures are rejected — they could be replayed with any fields.
    const message = await metadataUpdateMessage(mint, nonce, updates);
    let ok = false;
    try {
      ok = ed25519.verify(bs58.decode(signature), new TextEncoder().encode(message), bs58.decode(signer));
    } catch {
      ok = false;
    }
    if (!ok) return NextResponse.json({ error: "Bad signature — refresh the page and try again" }, { status: 401 });

    const validated = validateMetadataUpdates(updates);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

    // Single use: record the signature until it would have expired anyway.
    const fresh = await consumeOnce("meta-edit", signature, Math.ceil((nonce + MAX_AGE_MS) / 1000) + 60);
    if (!fresh) return NextResponse.json({ error: "This edit was already submitted" }, { status: 409 });

    if (!token.metadata_uri) {
      return NextResponse.json({ error: "This token doesn't have editable metadata" }, { status: 400 });
    }
    const idMatch = token.metadata_uri.match(/\/metadata\/([a-f0-9]{16})\.json$/);
    if (!idMatch) {
      return NextResponse.json({ error: "Metadata isn't hosted on sol.new — can't edit" }, { status: 400 });
    }
    const metadataId = idMatch[1];

    const currentRaw = await getMetadata(metadataId);
    if (!currentRaw) {
      return NextResponse.json({ error: "Metadata row missing" }, { status: 404 });
    }
    const current = JSON.parse(currentRaw) as Record<string, unknown>;

    // Apply validated edits — allowed keys only, https-only links (audit M-6).
    const next: Record<string, unknown> = { ...current };
    for (const [k, v] of Object.entries(validated.updates)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }

    const nextJson = JSON.stringify(next);
    if (nextJson.length > 16 * 1024) {
      return NextResponse.json({ error: "Metadata too large (max 16KB)" }, { status: 413 });
    }
    await updateMetadata(metadataId, nextJson);

    notifyEvent({
      kind: "metadata_update",
      emoji: "✏️",
      title: "Token metadata updated",
      fields: { mint, signer, ip },
    }, { req });

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[token/metadata] error:", redactRpcError(e));
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
