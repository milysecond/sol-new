/**
 * Minimal ANS-104 data item signer + Irys uploader (Workers-safe).
 *
 * No @irys/upload: it pulls Node fs/stream code that doesn't run on workerd.
 * This is the same byte layout @irys/bundles' SolanaSigner produces
 * (signature type 2, ed25519), signed with the sol.new dev wallet.
 *
 * Irys charges per upload from a prepaid balance (~4,000 lamports for any item
 * up to ~100 KiB). The dev wallet's Irys balance is topped up out of band
 * (scripts/irys-fund.mjs); an empty balance surfaces as IrysBalanceError.
 */
import nacl from "tweetnacl";

export const IRYS_UPLOAD_URL = "https://uploader.irys.xyz/tx/solana";
export const IRYS_GATEWAY = "https://gateway.irys.xyz";
/** Irys bills the same minimum up to ~100 KiB; keep items under it. */
export const IRYS_MAX_BYTES = 100 * 1024 - 2048;

export class IrysBalanceError extends Error {
  constructor() {
    super("Token storage balance is empty");
    this.name = "IrysBalanceError";
  }
}

const SIG_TYPE_ED25519 = 2;
const enc = new TextEncoder();

export type IrysTag = { name: string; value: string };

function concat(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

async function sha384(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-384", data as BufferSource));
}

type Chunk = Uint8Array | Chunk[];

/** Arweave deep hash (SHA-384). */
export async function deepHash(data: Chunk): Promise<Uint8Array> {
  if (Array.isArray(data)) {
    let acc = await sha384(enc.encode(`list${data.length}`));
    for (const c of data) acc = await sha384(concat([acc, await deepHash(c)]));
    return acc;
  }
  const tagHash = await sha384(enc.encode(`blob${data.byteLength}`));
  return sha384(concat([tagHash, await sha384(data)]));
}

/** Avro zig-zag varint (lengths here are always small, non-negative). */
function avroLong(n: number): number[] {
  let m = n * 2;
  const out: number[] = [];
  do {
    let b = m % 128;
    m = Math.floor(m / 128);
    if (m > 0) b |= 0x80;
    out.push(b);
  } while (m > 0);
  return out;
}

export function serializeTags(tags: IrysTag[]): Uint8Array {
  if (!tags.length) return new Uint8Array(0);
  const bytes: number[] = [...avroLong(tags.length)];
  for (const t of tags) {
    for (const s of [t.name, t.value]) {
      const b = enc.encode(s);
      bytes.push(...avroLong(b.byteLength), ...b);
    }
  }
  bytes.push(0);
  return Uint8Array.from(bytes);
}

function u16le(n: number): Uint8Array {
  return Uint8Array.from([n & 0xff, (n >> 8) & 0xff]);
}

function u64le(n: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type SignedDataItem = { id: string; bytes: Uint8Array };

/**
 * Build + sign an ANS-104 data item.
 * @param secretKey 64-byte ed25519 secret key (Solana Keypair.secretKey)
 */
export async function createSignedDataItem(
  data: Uint8Array,
  tags: IrysTag[],
  secretKey: Uint8Array,
  anchor: Uint8Array = crypto.getRandomValues(new Uint8Array(32)),
): Promise<SignedDataItem> {
  if (secretKey.length !== 64) throw new Error("Bad signer key");
  if (anchor.length !== 32) throw new Error("Anchor must be 32 bytes");
  const owner = secretKey.slice(32);
  const rawTags = serializeTags(tags);
  const message = await deepHash([
    enc.encode("dataitem"),
    enc.encode("1"),
    enc.encode(String(SIG_TYPE_ED25519)),
    owner,
    new Uint8Array(0), // target
    anchor,
    rawTags,
    data,
  ]);
  const signature = nacl.sign.detached(message, secretKey);
  const bytes = concat([
    u16le(SIG_TYPE_ED25519),
    signature,
    owner,
    Uint8Array.from([0]), // no target
    Uint8Array.from([1]),
    anchor,
    u64le(tags.length),
    u64le(rawTags.byteLength),
    rawTags,
    data,
  ]);
  const id = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", signature as BufferSource)));
  return { id, bytes };
}

export function irysGatewayUrl(id: string): string {
  return `${IRYS_GATEWAY}/${id}`;
}

/** True for https://gateway.irys.xyz/<id> only (base58 or base64url id). */
export function isIrysGatewayUrl(u: string): boolean {
  return /^https:\/\/gateway\.irys\.xyz\/[A-Za-z0-9_-]{32,64}$/.test(u);
}

/** Sign + upload to Irys. Returns the gateway URL. */
export async function uploadToIrys(
  data: Uint8Array,
  contentType: string,
  secretKey: Uint8Array,
  extraTags: IrysTag[] = [],
): Promise<{ id: string; url: string }> {
  if (data.byteLength > IRYS_MAX_BYTES) {
    throw new Error(`File too large (max ${Math.floor(IRYS_MAX_BYTES / 1024)} KB)`);
  }
  const item = await createSignedDataItem(
    data,
    [{ name: "Content-Type", value: contentType }, { name: "App-Name", value: "sol.new" }, ...extraTags],
    secretKey,
  );
  const res = await fetch(IRYS_UPLOAD_URL, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: item.bytes as BodyInit,
  });
  const text = await res.text();
  if (res.status === 402) throw new IrysBalanceError();
  if (!res.ok) throw new Error(`Irys upload failed (${res.status}): ${text.slice(0, 200)}`);
  let id = "";
  try {
    id = String((JSON.parse(text) as { id?: string }).id || "");
  } catch {
    /* fall through */
  }
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(id)) throw new Error("Irys returned no receipt id");
  return { id, url: irysGatewayUrl(id) };
}
