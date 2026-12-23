import type { TextBox } from "./types";
import { blobToDataUrl, canvasToPngBlob, drawableSize, loadCanvasImage } from "./exportImage";

/** Brand watermark on exports + share path */
export const WATERMARK = "sol.new/memes";

/** Logged-in sol.new username (cookie on .sol.new + localStorage). */
export function getLoggedInUsername(): string {
  if (typeof window === "undefined") return "";
  try {
    const fromLs =
      localStorage.getItem("sol.new.username") ||
      localStorage.getItem("memes.username") ||
      "";
    const raw = document.cookie || "";
    const m = raw.match(/(?:^|;\s*)solnew_user=([^;]*)/);
    const fromCookie = m ? decodeURIComponent(m[1]) : "";
    const q = new URLSearchParams(window.location.search).get("user") || "";
    const name = (fromCookie || fromLs || q).trim();
    if (!name) return "";
    if (name.startsWith("sol.new user")) return "";
    return name.replace(/^@/, "");
  } catch {
    return "";
  }
}


const WATERMARK_ALT = "@metasal";

export function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const raw = text.replace(/\r/g, "").trim();
  if (!raw) return [];
  // honor explicit newlines
  const paragraphs = raw.split("\n");
  const out: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${cur} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) cur = test;
      else {
        out.push(cur);
        cur = words[i];
      }
    }
    out.push(cur);
  }
  return out;
}

export function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  maxH: number,
  fontScale: number,
): number {
  let size = Math.min(maxH * 0.55, maxW * 0.22, 120) * fontScale;
  const min = 12;
  while (size > min) {
    ctx.font = `900 ${size}px Impact, Haettenschweiler, "Arial Black", system-ui, sans-serif`;
    const lines = wrapLines(ctx, text, maxW * 0.94);
    const lineH = size * 1.12;
    const totalH = Math.max(lineH, lines.length * lineH);
    const widest = Math.max(
      0,
      ...lines.map((l) => (l ? ctx.measureText(l).width : 0)),
    );
    if (totalH <= maxH * 0.94 && widest <= maxW * 0.96) return size;
    size -= 1;
  }
  return min;
}

export function drawBox(
  ctx: CanvasRenderingContext2D,
  box: TextBox,
  text: string,
  imgW: number,
  imgH: number,
) {
  const t = text.trim().toUpperCase();
  if (!t) return;

  const x = box.x * imgW;
  const y = box.y * imgH;
  const w = Math.max(8, box.w * imgW);
  const h = Math.max(8, box.h * imgH);
  const style = box.style || "impact";
  const fontScale = box.fontScale ?? 1;
  const size = fitFontSize(ctx, t, w, h, fontScale);
  ctx.font = `900 ${size}px Impact, Haettenschweiler, "Arial Black", system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  const align = box.align || "center";
  ctx.textAlign = align;

  const lines = wrapLines(ctx, t, w * 0.94);
  const lineH = size * 1.12;
  const blockH = lines.length * lineH;
  let cy = y + h / 2 - blockH / 2 + lineH / 2;
  const cx =
    align === "left" ? x + w * 0.05 : align === "right" ? x + w * 0.95 : x + w / 2;

  for (const line of lines) {
    if (!line) {
      cy += lineH;
      continue;
    }
    if (style === "plain") {
      ctx.fillStyle = "#111111";
      ctx.fillText(line, cx, cy, w * 0.96);
    } else {
      // Classic meme Impact: thick black outline + white fill
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.lineWidth = Math.max(3, size * 0.14);
      ctx.strokeStyle = "#000000";
      ctx.fillStyle = "#ffffff";
      ctx.strokeText(line, cx, cy, w * 0.96);
      ctx.fillText(line, cx, cy, w * 0.96);
    }
    cy += lineH;
  }
}

function markText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  align: CanvasTextAlign,
  baseline: CanvasTextBaseline,
) {
  ctx.font = `500 ${size}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineWidth = Math.max(0.6, size * 0.06);
  ctx.strokeStyle = "rgba(0,0,0,0.18)";
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

/** Tiny site (left) + username (top-right). */
function drawHiddenMetasal(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  username?: string | null,
) {
  ctx.save();
  const size = Math.max(7, Math.round(Math.min(w, h) * 0.012));
  const pad = Math.max(5, Math.round(Math.min(w, h) * 0.01));
  // LEFT — site
  markText(ctx, WATERMARK, pad, h - pad, size, "left", "bottom");
  // TOP RIGHT — logged in username
  const handle = (username || "").trim();
  if (handle) {
    const label = handle.startsWith("@") ? handle : `@${handle}`;
    markText(ctx, label, w - pad, pad, size, "right", "top");
  }
  ctx.restore();
}

export async function renderLocalMemeCanvas(
  blankUrl: string,
  boxes: TextBox[],
  texts: string[],
  opts?: { brand?: boolean; username?: string | null },
): Promise<HTMLCanvasElement> {
  const brand = opts?.brand !== false;
  const { image, release } = await loadCanvasImage(blankUrl);
  try {
    const { w, h } = drawableSize(image);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unsupported");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    boxes.forEach((box, i) => {
      drawBox(ctx, box, texts[i] || "", canvas.width, canvas.height);
    });
    if (brand) drawHiddenMetasal(ctx, canvas.width, canvas.height, opts?.username);
    return canvas;
  } finally {
    release();
  }
}

/** Render the finished meme as a PNG Blob (preferred for Download / Copy / share). */
export async function renderLocalMemeBlob(
  blankUrl: string,
  boxes: TextBox[],
  texts: string[],
  opts?: { brand?: boolean; username?: string | null },
): Promise<Blob> {
  const canvas = await renderLocalMemeCanvas(blankUrl, boxes, texts, opts);
  return canvasToPngBlob(canvas);
}

/** Render the finished meme as a PNG data URL (used for the on-screen preview). */
export async function renderLocalMeme(
  blankUrl: string,
  boxes: TextBox[],
  texts: string[],
  opts?: { brand?: boolean; username?: string | null },
): Promise<string> {
  const blob = await renderLocalMemeBlob(blankUrl, boxes, texts, opts);
  return blobToDataUrl(blob);
}

export function defaultBoxes(n: number): TextBox[] {
  if (n <= 0) return [];
  if (n === 1) {
    return [
      {
        id: "caption",
        label: "Caption",
        x: 0.04,
        y: 0.76,
        w: 0.92,
        h: 0.2,
        style: "impact",
        align: "center",
        fontScale: 1,
      },
    ];
  }
  if (n === 2) {
    return [
      {
        id: "top",
        label: "Top text",
        x: 0.04,
        y: 0.02,
        w: 0.92,
        h: 0.2,
        style: "impact",
        align: "center",
        fontScale: 1,
      },
      {
        id: "bottom",
        label: "Bottom text",
        x: 0.04,
        y: 0.78,
        w: 0.92,
        h: 0.2,
        style: "impact",
        align: "center",
        fontScale: 1,
      },
    ];
  }
  const boxes: TextBox[] = [];
  for (let i = 0; i < n; i++) {
    const band = 0.9 / n;
    boxes.push({
      id: `line-${i + 1}`,
      label: `Line ${i + 1}`,
      x: 0.04,
      y: 0.04 + i * (0.92 / n),
      w: 0.92,
      h: band * 0.85,
      style: "impact",
      align: "center",
      fontScale: 1,
    });
  }
  return boxes;
}
