"use client";
/**
 * Browser helpers for /manage: image downscale, and the sign → broadcast →
 * confirm flow for server-built (dev-sponsored) txs.
 */
import { Connection, Transaction, type Keypair } from "@solana/web3.js";
import { broadcastSignedTx, cosignAndBroadcastTx } from "@/lib/broadcast-tx";
import { verifyManageTx, type ManageExpect } from "@/lib/verify-tx";

export const IMAGE_MAX_BYTES = 96 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** Downscale stills over the storage limit (GIFs keep animation, so must already fit). */
export async function fitImage(file: File): Promise<File> {
  if (file.size <= IMAGE_MAX_BYTES) return file;
  if (file.type === "image/gif") throw new Error("GIFs must be under 96 KB. Try a smaller GIF or a PNG/JPG.");
  const bmp = await createImageBitmap(file);
  for (const [side, q] of [
    [512, 0.85],
    [512, 0.7],
    [384, 0.7],
    [256, 0.7],
  ] as const) {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
    const out = blob && blob.type === "image/webp" ? blob : await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (out && out.size <= IMAGE_MAX_BYTES) {
      return new File([out], file.name.replace(/\.\w+$/, out.type === "image/webp" ? ".webp" : ".jpg"), { type: out.type });
    }
  }
  throw new Error("Image is too large. Try a smaller one.");
}

export async function uploadLogo(file: File): Promise<{ url: string; contentType: string }> {
  const form = new FormData();
  form.append("image", await fitImage(file));
  const up = await fetch("/api/create/upload", { method: "POST", body: form });
  const j = (await up.json().catch(() => ({}))) as { url?: string; contentType?: string; error?: string };
  if (!up.ok || !j.url) throw new Error(j.error || "Image upload failed");
  return { url: j.url, contentType: j.contentType || file.type };
}

export type BuiltTx = {
  ok?: boolean;
  error?: string;
  transaction?: string;
  cosignToken?: string;
  signature?: string;
  metadataUri?: string;
  blockhash?: string;
  lastValidBlockHeight?: number;
};

export async function requestBuild(payload: Record<string, unknown>): Promise<BuiltTx> {
  const res = await fetch("/api/manage/build", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const built = (await res.json().catch(() => ({}))) as BuiltTx;
  if (!res.ok || !built.ok || !built.transaction) throw new Error(built.error || "Could not prepare this change");
  return built;
}

/** Sign (passkey keypair or injected wallet), send, confirm. Returns the signature. */
export async function signSendConfirm(
  built: BuiltTx,
  opts: { passkey: Keypair | null; /** What the user asked for; the tx is checked against it before anything is signed. */ expect: ManageExpect; rpc: string; rotateMainnetRpc?: () => string; onStage?: (s: "signing" | "sending" | "confirming") => void },
): Promise<string> {
  const tx = Transaction.from(Buffer.from(built.transaction!, "base64"));
  verifyManageTx(tx, opts.expect); // throws "Blocked unsafe transaction: …" before any signature
  let signed: Transaction;
  if (opts.passkey) {
    tx.partialSign(opts.passkey);
    signed = tx;
  } else {
    opts.onStage?.("signing");
    const { signTransactionWithInjected } = await import("@/lib/external-wallet");
    signed = await signTransactionWithInjected(tx);
  }
  opts.onStage?.("sending");
  const signature =
    !opts.passkey && built.cosignToken
      ? await cosignAndBroadcastTx(signed, built.cosignToken)
      : await broadcastSignedTx(
          signed.serialize({ requireAllSignatures: true, verifySignatures: false }),
          { rpc: opts.rpc, rotateMainnetRpc: opts.rotateMainnetRpc, skipPreflight: false },
        );
  opts.onStage?.("confirming");
  const connection = new Connection(opts.rpc, "confirmed");
  if (built.blockhash && built.lastValidBlockHeight != null) {
    await connection.confirmTransaction({ signature, blockhash: built.blockhash, lastValidBlockHeight: built.lastValidBlockHeight }, "confirmed");
  } else {
    await connection.confirmTransaction(signature, "confirmed");
  }
  return signature;
}
