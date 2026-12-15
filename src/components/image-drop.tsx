"use client";

import {
  cloneElement,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type ReactElement,
} from "react";

/**
 * Shared drag-and-drop + clipboard-paste support for image/logo upload fields.
 *
 * Wrap an existing picker element (button or <label>) with <ImageDropZone>:
 *
 *   <ImageDropZone onImage={acceptImage}>
 *     <button ...existing picker...>…</button>
 *   </ImageDropZone>
 *
 * - Dropping an image file onto the zone (or anywhere else on the page while the
 *   zone is mounted) feeds it to `onImage`, the same handler the file input uses.
 * - Pasting an image (screenshot, copied image from a browser) anywhere on the
 *   page does the same. Pastes that carry text *and* an image into a text field
 *   are left alone so normal text paste keeps working.
 * - Dropping a file elsewhere on the page never navigates the browser away.
 * - Pasted image URLs are ignored (no server fetching).
 */

type Handler = (file: File) => void;

type Zone = {
  onImage: { current: Handler };
  enabled: { current: boolean };
  setActive: (v: boolean) => void;
};

const zones: Zone[] = [];
let listening = false;
let dragDepth = 0;

function hasFiles(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  return types.includes("Files");
}

export function imageFileFromDataTransfer(dt: DataTransfer | null): File | null {
  if (!dt) return null;
  const files = Array.from(dt.files || []);
  const fromFiles = files.find((f) => f.type.startsWith("image/")) ?? files[0];
  if (fromFiles) return fromFiles;
  const item = Array.from(dt.items || []).find((i) => i.kind === "file" && i.type.startsWith("image/"));
  return item?.getAsFile() ?? null;
}

export function imageFileFromClipboard(cd: DataTransfer | null): File | null {
  if (!cd) return null;
  const items = Array.from(cd.items || []);
  const item = items.find((i) => i.kind === "file" && i.type.startsWith("image/"));
  const f = item?.getAsFile();
  if (f) return f;
  return Array.from(cd.files || []).find((x) => x.type.startsWith("image/")) ?? null;
}

function isTextField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !["file", "checkbox", "radio", "button", "submit", "reset", "range", "color"].includes(type);
  }
  return false;
}

function topZone(): Zone | null {
  for (let i = zones.length - 1; i >= 0; i--) {
    if (zones[i].enabled.current) return zones[i];
  }
  return null;
}

function setAllActive(v: boolean) {
  for (const z of zones) z.setActive(v && z.enabled.current);
}

function onWinDragEnter(e: DragEvent) {
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  dragDepth++;
  setAllActive(true);
}

function onWinDragOver(e: DragEvent) {
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
}

function onWinDragLeave(e: DragEvent) {
  if (!hasFiles(e.dataTransfer)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setAllActive(false);
}

function onWinDrop(e: DragEvent) {
  dragDepth = 0;
  setAllActive(false);
  if (!hasFiles(e.dataTransfer)) return;
  // Never let the browser open a dropped file.
  e.preventDefault();
  const zone = topZone();
  if (!zone) return;
  const file = imageFileFromDataTransfer(e.dataTransfer);
  if (file) zone.onImage.current(file);
}

function onDocPaste(e: ClipboardEvent) {
  const cd = e.clipboardData;
  const file = imageFileFromClipboard(cd);
  if (!file) return;
  const items = Array.from(cd?.items || []);
  if (isTextField(e.target) && items.some((i) => i.type.startsWith("text/"))) return;
  const zone = topZone();
  if (!zone) return;
  e.preventDefault();
  zone.onImage.current(file);
}

function ensureListening() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("dragenter", onWinDragEnter);
  window.addEventListener("dragover", onWinDragOver);
  window.addEventListener("dragleave", onWinDragLeave);
  window.addEventListener("drop", onWinDrop);
  document.addEventListener("paste", onDocPaste);
}

export function ImageDropZone({
  onImage,
  enabled = true,
  activeClassName = "!border-black/70 dark:!border-white/80 !bg-black/[0.06] dark:!bg-white/[0.1] scale-[1.02]",
  className = "contents",
  children,
}: {
  onImage: Handler;
  enabled?: boolean;
  activeClassName?: string;
  className?: string;
  children: ReactElement<{ className?: string }>;
}) {
  const [active, setActive] = useState(false);
  const onImageRef = useRef(onImage);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    onImageRef.current = onImage;
    enabledRef.current = enabled;
  });

  useEffect(() => {
    ensureListening();
    const zone: Zone = { onImage: onImageRef, enabled: enabledRef, setActive };
    zones.push(zone);
    return () => {
      const i = zones.indexOf(zone);
      if (i >= 0) zones.splice(i, 1);
    };
  }, []);

  const child = cloneElement(children, {
    className: [children.props.className, "transition", active && enabled ? activeClassName : ""]
      .filter(Boolean)
      .join(" "),
  });

  // Zone-level handlers just stop the event doing anything odd; the window
  // listener performs the actual drop so a drop is handled exactly once.
  const swallow = (e: ReactDragEvent) => {
    if (hasFiles(e.dataTransfer)) e.preventDefault();
  };

  return (
    <div
      className={className}
      data-image-drop-zone=""
      data-image-drop-active={active && enabled ? "true" : undefined}
      onDragOver={swallow}
      onDrop={swallow}
    >
      {child}
    </div>
  );
}
