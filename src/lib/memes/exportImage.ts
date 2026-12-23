/**
 * Canvas-safe image loading + PNG export helpers for the /memes studio.
 *
 * iOS WebKit (Safari and Chrome on iPhone) is unreliable with
 * `img.crossOrigin = "anonymous"` on same-origin URLs and with
 * `fetch(dataUrl)` to turn a canvas data URL back into a Blob. These helpers
 * load blanks through `fetch -> Blob -> object URL` (or `createImageBitmap`)
 * and export via `canvas.toBlob` instead.
 */

export type DrawableImage = CanvasImageSource & { width: number; height: number };

export function drawableSize(img: DrawableImage): { w: number; h: number } {
  const anyImg = img as unknown as { naturalWidth?: number; naturalHeight?: number; width: number; height: number };
  return {
    w: anyImg.naturalWidth || anyImg.width,
    h: anyImg.naturalHeight || anyImg.height,
  };
}

function loadHtmlImage(src: string, useCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
  });
}

function isInlineUrl(url: string): boolean {
  return url.startsWith("data:") || url.startsWith("blob:");
}

async function fetchAsBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Image unavailable (${res.status})`);
  const blob = await res.blob();
  if (!blob.size) throw new Error("Empty image");
  return blob;
}

/**
 * Load an image for canvas drawing without tainting the canvas.
 * - data:/blob: URLs are decoded directly (no network fetch).
 * - everything else is fetched as a Blob and decoded from an object URL.
 * Returns a `release` callback that must be called after drawing.
 */
export async function loadCanvasImage(
  url: string,
): Promise<{ image: DrawableImage; release: () => void }> {
  let blob: Blob | null = null;
  if (isInlineUrl(url)) {
    if (url.startsWith("data:")) {
      try {
        blob = dataUrlToBlob(url);
      } catch {
        blob = null;
      }
    } else {
      try {
        blob = await fetchAsBlob(url);
      } catch {
        blob = null;
      }
    }
    if (!blob) {
      const img = await loadHtmlImage(url, false);
      return { image: img, release: () => {} };
    }
  } else {
    try {
      blob = await fetchAsBlob(url);
    } catch (e) {
      // Last resort: classic <img> load (cross-origin blanks would taint, but
      // /memes routes every blank through the same-origin proxy).
      const img = await loadHtmlImage(url, true).catch(() => {
        throw e;
      });
      return { image: img, release: () => {} };
    }
  }

  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob);
      return {
        image: bmp,
        release: () => {
          try {
            bmp.close();
          } catch {
            /* ignore */
          }
        },
      };
    } catch {
      /* fall back to object URL + <img> */
    }
  }

  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(objUrl, false);
    return { image: img, release: () => URL.revokeObjectURL(objUrl) };
  } catch (e) {
    URL.revokeObjectURL(objUrl);
    throw e;
  }
}

/** Export a canvas as a PNG Blob (no data URL round-trip). */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      try {
        resolve(dataUrlToBlob(canvas.toDataURL("image/png")));
      } catch (e) {
        reject(e);
      }
      return;
    }
    canvas.toBlob((b) => {
      if (b && b.size) resolve(b.type === "image/png" ? b : new Blob([b], { type: "image/png" }));
      else reject(new Error("Canvas export failed"));
    }, "image/png");
  });
}

/** Decode a data: URL into a Blob without `fetch(dataUrl)` (breaks on iOS). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) throw new Error("Not a data URL");
  const meta = dataUrl.slice(5, comma);
  const isB64 = /;base64$/i.test(meta);
  const mime = meta.replace(/;base64$/i, "") || "application/octet-stream";
  const body = dataUrl.slice(comma + 1);
  if (!isB64) return new Blob([decodeURIComponent(body)], { type: mime });
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Read a Blob as a data URL via FileReader (avoids fetch). */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/** True on iPhone / iPad / iPod (incl. iPadOS desktop UA with touch). */
export function isIOSDevice(nav: { userAgent?: string; platform?: string; maxTouchPoints?: number } = navigator): boolean {
  const ua = nav.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return nav.platform === "MacIntel" && (nav.maxTouchPoints || 0) > 1;
}

/** True on phones/tablets where an <a download> is unreliable. */
export function isMobileDevice(
  nav: { userAgent?: string; platform?: string; maxTouchPoints?: number } = navigator,
): boolean {
  return isIOSDevice(nav) || /Android|Mobile/i.test(nav.userAgent || "");
}

export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";
}
