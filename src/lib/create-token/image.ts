/** Token logo rules shared by /create and /curve (browser only: uses canvas). */

export const IMAGE_MAX_BYTES = 96 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** Downscale stills that are over the storage limit (GIFs keep animation, so must already fit). */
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

/** Upload a logo for a token launch; returns the Irys URL + content type. */
export async function uploadTokenImage(file: File): Promise<{ url: string; contentType?: string }> {
  const fitted = await fitImage(file);
  const form = new FormData();
  form.append("image", fitted);
  const up = await fetch("/api/create/upload", { method: "POST", body: form });
  const j = (await up.json().catch(() => ({}))) as { url?: string; contentType?: string; error?: string };
  if (!up.ok || !j.url) throw new Error(j.error || "Image upload failed");
  return { url: j.url, contentType: j.contentType };
}
