"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  Search,
  Shuffle,
  X,
  Sparkles,
  Check,
  Plus,
  Minus,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  ClipboardCopy,
  Download,
  Upload,
  ClipboardPaste,
  Link2,
  Lock,
  LockOpen,
  Send,
} from "lucide-react";
import type { Template, TextBox } from "@/lib/memes/types";
import { CUSTOM_TEMPLATES } from "@/lib/memes/customTemplates";
import { DEFAULT_FACES, detectFaceId, sortFaces, type FaceDef } from "@/lib/memes/faces";
import { CORE_TITLES, prettyMemeName, splitMemeId } from "@/lib/memes/memeLabels";
import { rankMemeSearch } from "@/lib/memes/memeSearch";
import { defaultBoxes, getLoggedInUsername, renderLocalMeme, renderLocalMemeBlob, WATERMARK } from "@/lib/memes/renderLocalMeme";
import { dataUrlToBlob, isAbortError, isMobileDevice } from "@/lib/memes/exportImage";
import { loadDraft, saveDraft } from "@/lib/memes/draftMemes";
import { MemeStage } from "@/components/meme-stage";
import { Navbar } from "@/components/navbar";
import {
  MEME_HANDOFF_MAX_CHARS,
  MEME_HANDOFF_ROUTES,
  buildMemeHandoff,
  memeDescription,
  saveMemeHandoff,
  suggestMemeName,
  suggestMemeSymbol,
  type MemeHandoffTarget,
} from "@/lib/meme-handoff";
import { Rocket } from "lucide-react";

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12MB
/** sha256("metasal") — unlock clears sol.new/memes hidden branding on export */
const BRAND_UNLOCK_HASH =
  "b4cc6c14fe22bc2d57f65f8080f71d2c334ae77d4fdaadfbb8fd1f9e49b3d17f";
const BRAND_LS_KEY = "memes.brandOff.v1";

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(s),
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

const ASSET_PATH_RE = /^\/(templates|imgflip-metasal|faces)\//;

/**
 * Meme blanks live on memes.sol.new without CORS headers, which would taint
 * the export canvas. Load every blank/face through the same-origin proxy.
 */
function proxiedBlank(url: string) {
  if (!url) return url;
  if (url.startsWith("/api/memes/blank?") || url.startsWith("data:") || url.startsWith("blob:")) return url;
  if (url.startsWith("/")) {
    return ASSET_PATH_RE.test(url) ? "/api/memes/blank?path=" + encodeURIComponent(url) : url;
  }
  try {
    const u = new URL(url);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return url;
  } catch {
    return url;
  }
  return "/api/memes/blank?url=" + encodeURIComponent(url);
}

function normalizeMemegen(t: Template & { lines?: number }): Template {
  const lines = Math.max(1, Math.min(10, t.lines ?? 2));
  return {
    id: t.id,
    name: t.name,
    blank: proxiedBlank(t.blank),
    source: "memegen",
    lines,
    keywords: t.keywords,
    example: t.example,
    tag: "Original",
  };
}



type FaceVariant = {
  face: string;
  label: string;
  color: string;
  template: Template;
};

function faceAvatarSrc(v: FaceVariant): string {
  if (v.face === "original") return proxiedBlank(v.template.blank);
  return proxiedBlank(`/faces/${v.face}.jpg`);
}

function FacePicker({
  variants,
  currentFace,
  onPick,
}: {
  variants: FaceVariant[];
  currentFace: string;
  onPick: (tpl: Template) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateOverflow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 12);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 12);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateOverflow();
    const onScroll = () => updateOverflow();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(updateOverflow);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [updateOverflow, variants.length]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const el = scroller?.querySelector<HTMLElement>(`[data-face-id="${currentFace}"]`);
    if (!scroller || !el) return;
    const left = el.offsetLeft - scroller.clientWidth / 2 + el.offsetWidth / 2;
    scroller.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [currentFace]);

  const scrollBy = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(180, el.clientWidth * 0.6), behavior: "smooth" });
  };

  return (
    <div
      data-face-picker="true"
      className="relative border-b border-black/10 dark:border-white/10"
    >
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 z-10 w-12 bg-gradient-to-r from-white via-white/70 to-transparent dark:from-[#0f0d17] dark:via-[#0f0d17]/70 transition-opacity md:w-10 ${
          canLeft ? "opacity-100" : "opacity-0"
        }`}
      />
      <div
        className={`pointer-events-none absolute inset-y-0 right-0 z-10 w-12 bg-gradient-to-l from-white via-white/70 to-transparent dark:from-[#0f0d17] dark:via-[#0f0d17]/70 transition-opacity md:w-10 ${
          canRight ? "opacity-100" : "opacity-0"
        }`}
      />
      {(canLeft || canRight) && (
        <>
          <button
            type="button"
            aria-label="Scroll faces left"
            disabled={!canLeft}
            onClick={() => scrollBy(-1)}
            className={`absolute left-0.5 top-1/2 z-20 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-black/10 bg-white/90 text-gray-900 shadow-lg backdrop-blur-sm transition hover:bg-violet-50 dark:border-white/15 dark:bg-black/75 dark:text-white dark:hover:bg-white/15 md:left-1 md:h-8 md:w-8 ${
              canLeft ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Scroll faces right"
            disabled={!canRight}
            onClick={() => scrollBy(1)}
            className={`absolute right-0.5 top-1/2 z-20 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-black/10 bg-white/90 text-gray-900 shadow-lg backdrop-blur-sm transition hover:bg-violet-50 dark:border-white/15 dark:bg-black/75 dark:text-white dark:hover:bg-white/15 md:right-1 md:h-8 md:w-8 ${
              canRight ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </>
      )}
      <div
        ref={scrollerRef}
        role="tablist"
        aria-label="Choose a face"
        className="flex gap-2.5 overflow-x-auto scroll-smooth px-3 py-2 md:gap-3 md:px-12 md:py-3.5 [&::-webkit-scrollbar]:hidden"
        style={{
          WebkitOverflowScrolling: "touch",
          scrollbarWidth: "none",
        }}
      >
        {variants.map((v) => {
          const on = currentFace === v.face;
          return (
            <button
              key={v.face}
              type="button"
              role="tab"
              aria-selected={on}
              data-face-id={v.face}
              onClick={() => onPick(v.template)}
              className="group flex w-14 shrink-0 snap-start flex-col items-center gap-1 outline-none sm:w-[4.25rem] md:gap-1.5"
            >
              <span
                className={`block h-11 w-11 rounded-full p-[2px] transition md:h-14 md:w-14 ${
                  on
                    ? "bg-violet-600 shadow-[0_0_0_3px_rgba(124,58,237,0.28)]"
                    : "bg-transparent ring-2 ring-black/10 group-hover:ring-violet-500/50 group-hover:scale-[1.04] dark:ring-white/10"
                }`}
              >
                <img
                  src={faceAvatarSrc(v)}
                  alt=""
                  className="h-full w-full rounded-full object-cover bg-gray-200 dark:bg-neutral-800"
                  draggable={false}
                />
              </span>
              <span
                className={`max-w-full truncate text-center text-[11px] leading-tight ${
                  on ? "font-bold text-violet-600 dark:text-violet-400" : "font-medium text-gray-500 group-hover:text-gray-900 dark:text-white/50 dark:group-hover:text-white/85"
                }`}
              >
                {v.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function Home() {
  const [templates, setTemplates] = useState<Template[]>(() =>
    CUSTOM_TEMPLATES.map((t) => ({ ...t, blank: proxiedBlank(t.blank) })),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  /** face pack filter — ids from /api/faces (KV) */
  const [faceFilter, setFaceFilter] = useState<string>("all");
  const [faceDefs, setFaceDefs] = useState<FaceDef[]>(DEFAULT_FACES);
  const [selected, setSelected] = useState<Template | null>(null);
  const [boxes, setBoxes] = useState<TextBox[]>([]);
  const [texts, setTexts] = useState<string[]>([]);
  const [activeBox, setActiveBox] = useState(0);
  const [preview, setPreview] = useState("");
  const [imgLoading, setImgLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyMsg, setCopyMsg] = useState("Copy image");
  const [uploads, setUploads] = useState<Template[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** true = draw sol.new/memes watermark on export */
  const [brandOn, setBrandOn] = useState(true);
  const [wmUser, setWmUser] = useState("");
  useEffect(() => {
    setWmUser(getLoggedInUsername());
  }, []);
  const [brandPrompt, setBrandPrompt] = useState(false);
  const [brandPw, setBrandPw] = useState("");
  const [brandErr, setBrandErr] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  const deepLinkHandled = useRef(false);
  /** set once the user downloads / copies / shares / saves the finished meme */
  const [memeMade, setMemeMade] = useState(false);
  const [handoffBusy, setHandoffBusy] = useState<MemeHandoffTarget | null>(null);
  const [handoffErr, setHandoffErr] = useState("");

  useEffect(() => {
    try {
      if (localStorage.getItem(BRAND_LS_KEY) === "1") setBrandOn(false);
    } catch {
      /* ignore */
    }
  }, []);

  const open = useCallback((t: Template) => {
    setMemeMade(false);
    setHandoffErr("");
    const tpl = { ...t, blank: proxiedBlank(t.blank) };
    setSelected(tpl);
    const b =
      tpl.source === "local" && tpl.boxes?.length
        ? tpl.boxes.map((x) => ({ ...x, fontScale: x.fontScale ?? 1 }))
        : defaultBoxes(tpl.lines || 2);
    // restore draft captions if user left mid-edit
    const draft = loadDraft(tpl.id);
    let nextBoxes = b;
    if (
      draft?.boxes &&
      Array.isArray(draft.boxes) &&
      draft.boxes.length === b.length
    ) {
      // prefer saved layout when same box count
      nextBoxes = draft.boxes as typeof b;
    }
    setBoxes(nextBoxes);
    if (draft?.texts?.length) {
      const n = Math.max(nextBoxes.length, draft.texts.length);
      setTexts(
        Array.from({ length: n }, (_, i) =>
          (draft.texts[i] || "").toUpperCase(),
        ),
      );
    } else {
      setTexts(nextBoxes.map(() => ""));
    }
    setActiveBox(0);
    setImgLoading(false);
  }, []);

  const openFromBlob = useCallback(
    async (blob: Blob, nameHint = "Upload") => {
      if (!blob.type.startsWith("image/")) {
        alert("Please use an image file (PNG, JPG, WebP, GIF)");
        return;
      }
      if (blob.size > MAX_UPLOAD_BYTES) {
        alert("Image too large (max 12MB)");
        return;
      }
      const dataUrl = await fileToDataUrl(blob);
      if (!dataUrl.startsWith("data:image/")) {
        alert("Could not read image");
        return;
      }
      const id = `upload-${Date.now()}`;
      const tpl: Template = {
        id,
        name: nameHint.replace(/\.[^.]+$/, "") || "Your image",
        blank: dataUrl,
        source: "local",
        lines: 2,
        featured: true,
        tag: "Upload",
        keywords: ["upload", "custom", "paste"],
        boxes: defaultBoxes(2),
      };
      setUploads((prev) => [tpl, ...prev].slice(0, 24));
      open(tpl);
    },
    [open],
  );

  const onFilePick = useCallback(
    async (files: FileList | File[] | null) => {
      const list = files ? Array.from(files) : [];
      const img = list.find((f) => f.type.startsWith("image/"));
      if (!img) {
        if (list.length) alert("No image found in selection");
        return;
      }
      await openFromBlob(img, img.name || "Upload");
    },
    [openFromBlob],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("https://api.memegen.link/templates/");
        if (!res.ok) throw new Error(`API ${res.status}`);
        const data = (await res.json()) as Template[];
        if (!cancelled) {
          // CUSTOM_TEMPLATES is append-only → reverse for newest first
          setTemplates([
            ...[...CUSTOM_TEMPLATES].reverse().map((t) => ({ ...t, blank: proxiedBlank(t.blank) })),
            ...data.map(normalizeMemegen),
          ]);
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof Error
              ? `Classic pack offline (${e.message}) — your blanks still work`
              : "Failed to load classic templates",
          );
          setTemplates([...CUSTOM_TEMPLATES].reverse().map((t) => ({ ...t, blank: proxiedBlank(t.blank) })));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Deep links:
  // https://memes.sal.fun/?t=honest-toly-farmer&top=HELLO&bottom=WORLD
  // https://memes.sal.fun/t/honest-toly-farmer?c0=HELLO&c1=WORLD
  useEffect(() => {
    if (loading) return;
    if (typeof window === "undefined") return;
    if (deepLinkHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    // path /t/id already rewritten to ?t=id by app/t/[id]
    const tid = (
      params.get("t") ||
      params.get("template") ||
      params.get("id") ||
      ""
    ).trim();
    const qParam = (params.get("q") || "").trim();
    if (qParam) setQ(qParam);
    const faceParam = (params.get("face") || "").trim().toLowerCase();
    if (faceParam) setFaceFilter(faceParam);
    if (
      !tid &&
      !params.get("top") &&
      !params.get("bottom") &&
      !params.get("c0")
    ) {
      return;
    }

    const pool = [...uploads, ...templates];
    const needle = tid.toLowerCase();
    const match =
      pool.find((x) => x.id.toLowerCase() === needle) ||
      pool.find((x) => x.name.toLowerCase() === needle) ||
      pool.find((x) => x.id.toLowerCase().includes(needle)) ||
      pool.find((x) =>
        (x.keywords || []).some((k) => k.toLowerCase() === needle),
      ) ||
      pool.find((x) => x.name.toLowerCase().includes(needle)) ||
      (needle
        ? null
        : pool.find((x) => x.id === "drake" || x.id === "toly-drake-hotline"));

    if (!match) return;
    deepLinkHandled.current = true;

    open(match);
    const top = params.get("top") || params.get("c0") || "";
    const bottom = params.get("bottom") || params.get("c1") || "";
    const c2 = params.get("c2") || "";
    const c3 = params.get("c3") || "";
    const captions = [top, bottom, c2, c3].map((s) => s.toUpperCase());
    if (captions.some(Boolean)) {
      window.setTimeout(() => {
        setTexts((prev) => {
          const n = Math.max(prev.length, match.lines || 2, 2);
          return Array.from(
            { length: n },
            (_, i) => captions[i] || prev[i] || "",
          );
        });
      }, 0);
    }
  }, [loading, templates, uploads, open]);

  // paste image from clipboard (⌘V / Ctrl+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) void openFromBlob(file, "Pasted image");
          return;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [openFromBlob]);

  const allTemplates = useMemo(
    () => [...uploads, ...templates],
    [uploads, templates],
  );

  // Load face packs from API (Cloudflare KV-backed)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("https://memes.sol.new/api/faces", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { faces?: FaceDef[] };
        if (!cancelled && Array.isArray(data.faces) && data.faces.length) {
          setFaceDefs(data.faces);
        }
      } catch {
        /* keep DEFAULT_FACES */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const faceOf = useCallback(
    (t: Template) => detectFaceId(t, faceDefs),
    [faceDefs],
  );

  const isTolyTemplate = useCallback(
    (t: Template) => faceOf(t) === "toly",
    [faceOf],
  );

  const applyFaceFilter = useCallback(
    (list: Template[]) => {
      if (faceFilter === "all") return list;
      if (faceFilter === "original" || faceFilter === "non-toly") {
        return list.filter((t) => faceOf(t) === "original");
      }
      return list.filter((t) => faceOf(t) === faceFilter);
    },
    [faceFilter, faceOf],
  );

  const faceVariants = useMemo(() => {
    if (!selected || selected.id.startsWith("upload-")) return [];
    const { core } = splitMemeId(selected.id);
    if (!core) return [];
    const byFace = new Map<string, Template>();
    for (const t of allTemplates) {
      if (t.tag === "Upload" || t.id.startsWith("upload-")) continue;
      const parts = splitMemeId(t.id);
      if (parts.core !== core) continue;
      const face = parts.face || "original";
      if (!byFace.has(face) || t.id === (face === "original" ? core : `${face}-${core}`)) {
        byFace.set(face, t);
      }
    }
    const exactOriginal = allTemplates.find((t) => t.id === core);
    if (exactOriginal) byFace.set("original", exactOriginal);
    const out: { face: string; label: string; color: string; template: Template }[] = [];
    const seen = new Set<string>();
    const pushFace = (face: string, fallbackLabel?: string, fallbackColor = "white") => {
      const tpl = byFace.get(face);
      if (!tpl || seen.has(face)) return;
      const def = faceDefs.find((f) => f.id === face);
      out.push({
        face,
        label: def?.label || fallbackLabel || face.charAt(0).toUpperCase() + face.slice(1),
        color: def?.color || fallbackColor,
        template: tpl,
      });
      seen.add(face);
    };
    pushFace("original", "Original", "sky");
    for (const f of sortFaces(faceDefs.filter((f) => f.enabled && f.id !== "all" && f.id !== "original"))) {
      pushFace(f.id);
    }
    for (const face of byFace.keys()) pushFace(face);
    // Original first, then A–Z by label.
    const sorted = sortFaces(out);
    return sorted.length > 1 ? sorted : [];
  }, [selected, allTemplates, faceDefs]);

  const currentFace = selected ? splitMemeId(selected.id).face || "original" : "original";

  const switchSelectedFace = useCallback(
    (tpl: Template) => {
      if (!selected || tpl.id === selected.id) return;
      const next = { ...tpl, blank: proxiedBlank(tpl.blank) };
      const nextBoxes =
        next.source === "local" && next.boxes?.length
          ? next.boxes.map((x) => ({ ...x, fontScale: x.fontScale ?? 1 }))
          : defaultBoxes(next.lines || 2);
      setSelected(next);
      if (boxes.length !== nextBoxes.length) {
        setBoxes(nextBoxes);
        setTexts(nextBoxes.map((_, i) => texts[i] || ""));
        setActiveBox((i) => (i < nextBoxes.length ? i : 0));
      }
    },
    [selected, boxes, texts],
  );

  const cycleSelectedFace = useCallback(
    (dir: -1 | 1) => {
      if (faceVariants.length < 2) return false;
      const i = faceVariants.findIndex((v) => v.face === currentFace);
      const next =
        faceVariants[(Math.max(i, 0) + dir + faceVariants.length) % faceVariants.length];
      switchSelectedFace(next.template);
      return true;
    },
    [faceVariants, currentFace, switchSelectedFace],
  );

  const editorHeading = useMemo(() => {
    if (!selected) return "";
    const { core } = splitMemeId(selected.id);
    const coreTitle = CORE_TITLES[core] || prettyMemeName(core, selected.name);
    if (currentFace === "original") return coreTitle;
    const label =
      faceVariants.find((v) => v.face === currentFace)?.label ||
      faceDefs.find((f) => f.id === currentFace)?.label ||
      currentFace;
    return `${coreTitle} · ${label}`;
  }, [selected, currentFace, faceVariants, faceDefs]);


  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    let list = allTemplates;
    if (s) {
      list = rankMemeSearch(list, s, faceOf);
    }
    return applyFaceFilter(list);
  }, [allTemplates, q, applyFaceFilter, faceOf]);

  const featuredByFace = useMemo(() => {
    const map = new Map<string, Template[]>();
    for (const t of allTemplates) {
      if (!t.featured || t.tag === "Upload") continue;
      if (t.source && t.source !== "local" && faceOf(t) === "original") continue;
      const f = faceOf(t);
      if (!map.has(f)) map.set(f, []);
      map.get(f)!.push(t);
    }
    return map;
  }, [allTemplates, faceOf]);

  const featuredToly = useMemo(
    () => applyFaceFilter(featuredByFace.get("toly") || []),
    [featuredByFace, applyFaceFilter],
  );

  const featuredOriginal = useMemo(
    () => applyFaceFilter(featuredByFace.get("original") || []),
    [featuredByFace, applyFaceFilter],
  );

  const featured = useMemo(() => {
    const out: Template[] = [];
    for (const list of featuredByFace.values()) out.push(...list);
    return applyFaceFilter(out);
  }, [featuredByFace, applyFaceFilter]);

  const metasalTemplates = useMemo(
    () =>
      applyFaceFilter(
        allTemplates.filter(
          (t) =>
            t.source === "local" &&
            !isTolyTemplate(t) &&
            (t.keywords || []).some((k) => k.toLowerCase() === "metasal") &&
            !t.featured,
        ),
      ),
    [allTemplates, applyFaceFilter, isTolyTemplate],
  );

  const uploadTemplates = useMemo(
    () => allTemplates.filter((t) => t.tag === "Upload"),
    [allTemplates],
  );

  const random = useCallback(() => {
    if (!filtered.length) return;
    open(filtered[Math.floor(Math.random() * filtered.length)]);
  }, [filtered, open]);

  const templateIndex = useMemo(() => {
    if (!selected) return -1;
    return filtered.findIndex((t) => t.id === selected.id);
  }, [selected, filtered]);

  const goTemplate = useCallback(
    (dir: -1 | 1) => {
      if (!filtered.length) return;
      // persist current captions before leaving
      if (selected) saveDraft(selected.id, texts, boxes);
      const i = templateIndex < 0 ? 0 : templateIndex;
      open(filtered[(i + dir + filtered.length) % filtered.length]);
    },
    [filtered, templateIndex, open, selected, texts, boxes],
  );

  // auto-save drafts while typing / moving boxes
  useEffect(() => {
    if (!selected) return;
    const t = window.setTimeout(() => {
      saveDraft(selected.id, texts, boxes);
    }, 250);
    return () => window.clearTimeout(t);
  }, [selected, texts, boxes]);

  // while editor open: block horizontal overscroll (mobile BF gesture)
  useEffect(() => {
    if (!selected) return;
    const prevHtml = document.documentElement.style.overscrollBehaviorX;
    const prevBody = document.body.style.overscrollBehaviorX;
    document.documentElement.style.overscrollBehaviorX = "none";
    document.body.style.overscrollBehaviorX = "none";
    return () => {
      document.documentElement.style.overscrollBehaviorX = prevHtml;
      document.body.style.overscrollBehaviorX = prevBody;
    };
  }, [selected]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (!cycleSelectedFace(-1)) goTemplate(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (!cycleSelectedFace(1)) goTemplate(1);
      } else if (e.key === "Escape") {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, goTemplate, cycleSelectedFace]);

  useEffect(() => {
    if (!selected) {
      setPreview("");
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      (async () => {
        setImgLoading(true);
        try {
          const url = await renderLocalMeme(selected.blank, boxes, texts, {
            brand: brandOn,
            username: wmUser,
          });
          if (!cancelled) setPreview(url);
        } catch {
          if (!cancelled) setPreview(selected.blank);
        } finally {
          if (!cancelled) setImgLoading(false);
        }
      })();
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [selected, texts, boxes, brandOn, wmUser]);

  // Read ?face= on first load (independent of template loading)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const f = (new URLSearchParams(window.location.search).get("face") || "")
      .trim()
      .toLowerCase();
    if (f) setFaceFilter(f);
  }, []);

  // Keep ?face= in the URL in sync with the filter chips while browsing
  useEffect(() => {
    if (selected || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (faceFilter && faceFilter !== "all") params.set("face", faceFilter);
    else params.delete("face");
    const qs = params.toString();
    const next = qs ? `?${qs}` : window.location.pathname;
    if (window.location.search !== (qs ? `?${qs}` : "")) {
      window.history.replaceState(null, "", next);
    }
  }, [faceFilter, selected]);

  // Keep deep-link URL in sync while editing (shareable)
  useEffect(() => {
    if (!selected || typeof window === "undefined") return;
    if (selected.id.startsWith("upload-")) return;
    const params = new URLSearchParams();
    params.set("t", selected.id);
    texts.forEach((tx, i) => {
      const v = (tx || "").trim();
      if (!v) return;
      if (i === 0) params.set("top", v);
      else if (i === 1) params.set("bottom", v);
      else params.set(`c${i}`, v);
    });
    const next = `?${params.toString()}`;
    if (window.location.search !== next) {
      window.history.replaceState(null, "", next);
    }
  }, [selected, texts]);

  const buildShareUrl = useCallback(() => {
    if (!selected || typeof window === "undefined") return "";
    if (selected.id.startsWith("upload-")) {
      return `${window.location.origin}/memes`;
    }
    const params = new URLSearchParams();
    params.set("t", selected.id);
    texts.forEach((tx, i) => {
      const v = (tx || "").trim();
      if (!v) return;
      if (i === 0) params.set("top", v);
      else if (i === 1) params.set("bottom", v);
      else params.set(`c${i}`, v);
    });
    return `${window.location.origin}/memes?${params.toString()}`;
  }, [selected, texts]);

  const copyShareLink = useCallback(async () => {
    const url = buildShareUrl();
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 1500);
  }, [buildShareUrl]);

  const tryUnlockBrandOff = useCallback(async () => {
    setBrandErr("");
    const h = await sha256Hex(brandPw.trim());
    if (h !== BRAND_UNLOCK_HASH) {
      setBrandErr("Wrong password");
      return;
    }
    setBrandOn(false);
    try {
      localStorage.setItem(BRAND_LS_KEY, "1");
    } catch {
      /* ignore */
    }
    setBrandPrompt(false);
    setBrandPw("");
  }, [brandPw]);

  const reenableBrand = useCallback(() => {
    setBrandOn(true);
    try {
      localStorage.removeItem(BRAND_LS_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const setTextAt = (i: number, v: string) => {
    setTexts((prev) => {
      const next = [...prev];
      next[i] = v.toUpperCase();
      return next;
    });
  };

  const addBox = () => {
    if (!selected || boxes.length >= 8) return;
    const i = boxes.length;
    setBoxes((b) => [
      ...b,
      {
        id: `extra-${Date.now()}`,
        label: `Caption ${i + 1}`,
        x: 0.08,
        y: Math.min(0.08 + i * 0.14, 0.78),
        w: 0.84,
        h: 0.14,
        style: "impact",
        align: "center",
        fontScale: 1,
      },
    ]);
    setTexts((t) => [...t, ""]);
    setActiveBox(i);
  };

  const removeBox = () => {
    if (boxes.length <= 1) return;
    setBoxes((b) => b.slice(0, -1));
    setTexts((t) => t.slice(0, -1));
    setActiveBox((i) => Math.max(0, Math.min(i, boxes.length - 2)));
  };

  const setFontScale = (scale: number) => {
    if (activeBox < 0 || !boxes[activeBox]) return;
    setBoxes((prev) =>
      prev.map((b, i) => (i === activeBox ? { ...b, fontScale: scale } : b)),
    );
  };

  /** Rendered PNG blobs, keyed by the inputs that produced them (one entry). */
  const blobCacheRef = useRef<{ key: string; blob: Blob } | null>(null);
  const memeKey = useCallback(() => {
    if (!selected) return "";
    return JSON.stringify([selected.id, selected.blank, boxes, texts, brandOn, wmUser]);
  }, [selected, boxes, texts, brandOn, wmUser]);

  const getMemeBlob = useCallback(async (): Promise<Blob> => {
    if (!selected) throw new Error("No meme selected");
    const key = memeKey();
    const cached = blobCacheRef.current;
    if (cached && cached.key === key) return cached.blob;
    let blob: Blob;
    if (preview.startsWith("data:image/png")) {
      // preview is already the finished render; decode without fetch(dataUrl)
      blob = dataUrlToBlob(preview);
    } else {
      blob = await renderLocalMemeBlob(selected.blank, boxes, texts, { brand: brandOn, username: wmUser });
    }
    if (blob.type !== "image/png") blob = new Blob([await blob.arrayBuffer()], { type: "image/png" });
    if (!blob.size || blob.size < 100) throw new Error("Empty meme export");
    blobCacheRef.current = { key, blob };
    return blob;
  }, [preview, selected, boxes, texts, brandOn, wmUser, memeKey]);

  /** Start rendering now and return a promise (used to keep the iOS user gesture for Copy). */
  const startMemeBlob = useCallback((): Promise<Blob> => {
    const p = getMemeBlob();
    p.catch(() => {});
    return p;
  }, [getMemeBlob]);

  // Pre-render the finished meme so Download/Copy can act immediately on tap (iOS gesture rules)
  useEffect(() => {
    if (!selected || !preview.startsWith("data:image/png")) return;
    const key = memeKey();
    if (blobCacheRef.current?.key === key) return;
    try {
      blobCacheRef.current = { key, blob: dataUrlToBlob(preview) };
    } catch {
      /* ignore */
    }
  }, [selected, preview, memeKey]);

  /** Inline "long-press to save" sheet shown when programmatic save/copy fails on mobile. */
  const [saveSheet, setSaveSheet] = useState<{ url: string; revoke: boolean } | null>(null);
  const closeSaveSheet = useCallback(() => {
    setSaveSheet((cur) => {
      if (cur?.revoke) window.setTimeout(() => URL.revokeObjectURL(cur.url), 1000);
      return null;
    });
  }, []);
  const openSaveSheet = useCallback(async (blob?: Blob | null) => {
    try {
      const b = blob ?? (await getMemeBlob());
      const url = URL.createObjectURL(b);
      setSaveSheet({ url, revoke: true });
      setMemeMade(true);
      return;
    } catch {
      /* fall back to whatever preview we have */
    }
    if (preview) {
      setSaveSheet({ url: preview, revoke: false });
      setMemeMade(true);
    }
  }, [getMemeBlob, preview]);

  /** Export the finished meme (PNG, downscaled if needed) as a data URL for handoff. */
  const exportMemeDataUrl = useCallback(async (): Promise<string> => {
    const blob = await getMemeBlob();
    let dataUrl = await fileToDataUrl(blob);
    if (dataUrl.length <= MEME_HANDOFF_MAX_CHARS) return dataUrl;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new window.Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("decode failed"));
      i.src = dataUrl;
    });
    for (const maxSide of [1280, 1024, 800, 640]) {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = c.getContext("2d");
      if (!ctx) break;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      dataUrl = c.toDataURL("image/png");
      if (dataUrl.length <= MEME_HANDOFF_MAX_CHARS) return dataUrl;
    }
    return dataUrl;
  }, [getMemeBlob]);

  const handoffMeme = useCallback(
    async (target: MemeHandoffTarget) => {
      if (!selected || handoffBusy) return;
      setHandoffBusy(target);
      setHandoffErr("");
      try {
        const image = await exportMemeDataUrl();
        const templateName = selected.id.startsWith("upload-")
          ? "Upload"
          : prettyMemeName(selected.id, selected.name);
        const name = suggestMemeName(texts, templateName);
        const payload = buildMemeHandoff({
          target,
          image,
          name,
          symbol: suggestMemeSymbol(name),
          description: memeDescription(texts, templateName),
        });
        if (!payload || !saveMemeHandoff(payload)) {
          setHandoffErr("Could not carry this meme over — download it and upload it there instead.");
          setHandoffBusy(null);
          return;
        }
        window.location.assign(MEME_HANDOFF_ROUTES[target]);
      } catch {
        setHandoffErr("Could not export this meme. Try again.");
        setHandoffBusy(null);
      }
    },
    [selected, handoffBusy, exportMemeDataUrl, texts],
  );

  const anchorDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.type = "image/png";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // keep the URL alive for 60s so iOS/mobile browsers finish saving/opening it
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const download = useCallback(async () => {
    if (!selected) return;
    const filename = `${selected.id}-meme.png`;
    let blob: Blob | null = null;
    try {
      // use the pre-rendered blob synchronously when available so the iOS share sheet
      // is opened inside the tap's user gesture
      const cached = blobCacheRef.current;
      blob = cached && cached.key === memeKey() ? cached.blob : await getMemeBlob();
    } catch (e) {
      console.error(e);
      await openSaveSheet(null);
      return;
    }
    setMemeMade(true);

    const mobile = isMobileDevice();
    if (mobile && typeof navigator.share === "function") {
      const file = new File([blob], filename, { type: "image/png" });
      let canShareFiles = false;
      try {
        canShareFiles =
          typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
      } catch {
        canShareFiles = false;
      }
      if (canShareFiles) {
        try {
          await navigator.share({ files: [file], title: prettyMemeName(selected.id, selected.name) });
          return;
        } catch (e) {
          // AbortError = user closed the share sheet: not an error
          if (isAbortError(e)) return;
          // share failed (e.g. lost user activation) -> long-press fallback
          await openSaveSheet(blob);
          return;
        }
      }
    }

    try {
      anchorDownload(blob, filename);
      // iOS ignores the download attribute and just navigates; give a reliable fallback too
      if (mobile && typeof navigator.share !== "function") await openSaveSheet(blob);
    } catch (e) {
      console.error(e);
      await openSaveSheet(blob);
    }
  }, [selected, getMemeBlob, openSaveSheet, memeKey]);

  const markCopied = (msg: string) => {
    setCopyMsg(msg);
    setCopied(true);
    setMemeMade(true);
    window.setTimeout(() => {
      setCopied(false);
      setCopyMsg("Copy image");
    }, 1600);
  };

  const copyImage = useCallback(async () => {
    if (!selected) return;
    const canWrite =
      typeof ClipboardItem !== "undefined" &&
      !!navigator.clipboard &&
      typeof navigator.clipboard.write === "function";

    // Kick off the clipboard write synchronously inside the tap handler, passing the
    // Promise<Blob> straight to ClipboardItem so iOS Safari keeps the user gesture.
    let writePromise: Promise<void> | null = null;
    const blobPromise = startMemeBlob();
    if (canWrite) {
      try {
        writePromise = navigator.clipboard.write([
          new ClipboardItem({ "image/png": blobPromise }),
        ]);
      } catch {
        writePromise = null; // browser rejects Promise-valued ClipboardItem
      }
    }

    if (writePromise) {
      try {
        await writePromise;
        markCopied("Image copied");
        return;
      } catch (e) {
        console.error(e);
      }
    }

    let blob: Blob | null = null;
    try {
      blob = await blobPromise;
    } catch (e) {
      console.error(e);
      await openSaveSheet(null);
      return;
    }

    if (canWrite && !writePromise) {
      // fallback: resolved Blob
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        markCopied("Image copied");
        return;
      } catch (e) {
        console.error(e);
      }
    }

    if (isMobileDevice()) {
      await openSaveSheet(blob);
      return;
    }

    // desktop fallback: open image in new tab
    try {
      const url = URL.createObjectURL(blob);
      const w = window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (w) {
        markCopied("Opened image");
        return;
      }
    } catch {
      /* ignore */
    }
    await openSaveSheet(blob);
  }, [selected, startMemeBlob, openSaveSheet]);

  /** Prefer native image share; fall back to open compose with deep link */
  const shareNativeImage = useCallback(
    async (_text?: string, _url?: string) => {
      if (!selected) return false;
      try {
        const blob = await getMemeBlob();
        const file = new File([blob], `${selected.id}-meme.png`, {
          type: "image/png",
        });
        if (
          typeof navigator.share === "function" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [file] })
        ) {
          // Image only — never attach caption text
          await navigator.share({
            files: [file],
            title: prettyMemeName(selected.id, selected.name) || "meme",
          });
          setMemeMade(true);
          return true;
        }
      } catch (e) {
        // user cancel or unsupported
        if ((e as Error)?.name === "AbortError") return true;
      }
      return false;
    },
    [selected, getMemeBlob],
  );

  const shareToX = useCallback(async () => {
    if (!selected) return;
    const url = buildShareUrl();
    // Prefer native image share (image only, no caption text)
    if (await shareNativeImage("", url)) return;
    // Desktop fallback: deep link only (no caption dump)
    const intent = new URL("https://twitter.com/intent/tweet");
    const tweet = url || "https://sol.new/memes";
    intent.searchParams.set("text", tweet);
    window.open(intent.toString(), "_blank", "noopener,noreferrer");
  }, [selected, buildShareUrl, shareNativeImage]);

  const shareToTG = useCallback(async () => {
    if (!selected) return;
    const url = buildShareUrl();
    if (await shareNativeImage("", url)) return;
    const intent = new URL("https://t.me/share/url");
    if (url) intent.searchParams.set("url", url);
    intent.searchParams.set("text", url || "https://sol.new/memes");
    window.open(intent.toString(), "_blank", "noopener,noreferrer");
  }, [selected, buildShareUrl, shareNativeImage]);

  const rest = useMemo(() => {
    const featuredIds = new Set(featured.map((t) => t.id));
    return filtered.filter(
      (t) => t.tag !== "Upload" && !featuredIds.has(t.id),
    );
  }, [filtered, featured]);

  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f7fa] text-gray-900 dark:bg-[#07060b] dark:text-white">
    <Navbar />
    <div
      className="relative mx-auto min-h-dvh w-full max-w-7xl px-3 pb-28 pt-3 text-gray-900 dark:text-white sm:px-6 md:px-8 md:pt-10 md:pb-20"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void onFilePick(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void onFilePick(e.target.files);
          e.target.value = "";
        }}
      />
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="rounded-3xl border-2 border-dashed border-violet-500 bg-white/95 dark:bg-[#0f0d17]/90 px-10 py-8 text-center">
            <Upload className="mx-auto mb-3 h-8 w-8 text-violet-600 dark:text-violet-400" />
            <div className="text-lg font-bold text-violet-600 dark:text-violet-400">Drop image to caption</div>
          </div>
        </div>
      )}
      <header className="mb-3 flex flex-col gap-3 md:mb-12 md:gap-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-3 hidden items-center gap-2 rounded-full border border-violet-500/25 bg-violet-500/10 px-3 py-1 text-xs font-semibold tracking-wide text-violet-700 dark:text-violet-300 md:inline-flex">
            <Sparkles className="h-3.5 w-3.5" />
            {allTemplates.length
              ? `${allTemplates.length.toLocaleString("en-US")} blanks · upload/paste yours`
              : "Blanks"}
          </div>
          <h1 className="text-2xl font-bold tracking-tight md:text-5xl">
            Memes
          </h1>
          <p className="mt-2 hidden max-w-xl text-sm text-gray-500 dark:text-white/55 md:block md:text-base">
            Original blanks and Toly face-swaps — filter above, then caption ·
            drag · download/copy.
          </p>
        </div>

        <div className="grid w-full grid-cols-3 gap-2 md:flex md:w-auto md:min-w-[420px] md:flex-row md:gap-3">
          <label className="relative col-span-3 md:col-span-1 md:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 dark:text-white/40" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search Drake, Harold, Solana…"
              className="min-h-11 w-full rounded-xl border border-black/15 bg-black/[0.03] py-2.5 pl-10 pr-4 text-base text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/25 dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder:text-white/35 md:rounded-2xl md:py-3 md:text-sm"
            />
          </label>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/10 px-2 py-2 text-sm font-semibold text-violet-700 transition hover:bg-violet-500/20 dark:text-violet-300 md:gap-2 md:rounded-2xl md:px-4 md:py-3"
          >
            <Upload className="h-4 w-4" />
            Upload
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const items = await navigator.clipboard.read();
                for (const item of items) {
                  const type = item.types.find((t) => t.startsWith("image/"));
                  if (!type) continue;
                  const blob = await item.getType(type);
                  await openFromBlob(blob, "Pasted image");
                  return;
                }
                alert("No image on clipboard — copy an image, then try again (or ⌘V)");
              } catch {
                alert("Paste blocked — click the page and press ⌘V / Ctrl+V with an image copied");
              }
            }}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-black/5 px-2 py-2 text-sm font-semibold text-gray-700 transition hover:bg-black/10 hover:text-gray-900 dark:border-white/10 dark:bg-white/5 dark:text-white/80 dark:hover:bg-white/10 dark:hover:text-white md:gap-2 md:rounded-2xl md:px-4 md:py-3"
            title="Paste image from clipboard"
          >
            <ClipboardPaste className="h-4 w-4" />
            Paste
          </button>
          <button
            type="button"
            onClick={random}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-2 py-2 text-sm font-semibold text-white shadow-[0_0_18px_rgba(124,58,237,0.3)] transition hover:bg-violet-500 md:gap-2 md:rounded-2xl md:px-4 md:py-3"
          >
            <Shuffle className="h-4 w-4" />
            Random
          </button>
        </div>
      </header>

      <div className="sticky top-0 z-20 -mx-3 mb-3 border-b border-black/10 bg-white/90 px-3 py-2 backdrop-blur dark:border-white/10 dark:bg-[#07060b]/92 md:static md:mx-0 md:mb-8 md:border-0 md:bg-transparent md:px-0 md:py-0 md:backdrop-blur-none">
        <div className="flex items-center gap-2 overflow-x-auto md:flex-wrap md:overflow-visible [&::-webkit-scrollbar]:hidden" style={{ scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}>
        <span className="mr-1 shrink-0 text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500 dark:text-white/45">
          Face
        </span>
        {sortFaces(faceDefs.filter((f) => f.enabled))
          .map((f) => {
            const on = faceFilter === f.id;
            const activeCls =
              "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-violet-600 px-4 py-2 text-sm font-bold text-white shadow-[0_0_14px_rgba(124,58,237,0.3)] ring-2 ring-violet-500/30 md:min-h-0 md:px-3.5 md:py-1.5 md:text-xs md:ring-0";
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFaceFilter(f.id)}
                aria-pressed={on}
                className={
                  on
                    ? activeCls
                    : "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-black/10 bg-black/[0.03] px-4 py-2 text-sm font-semibold text-gray-700 transition hover:border-violet-500/40 hover:text-gray-900 dark:border-white/15 dark:bg-white/5 dark:text-white/75 dark:hover:text-white md:min-h-0 md:px-3.5 md:py-1.5 md:text-xs"
                }
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 py-24 text-gray-500 dark:text-white/50">
          <Loader2 className="h-5 w-5 animate-spin" />
          Loading templates…
        </div>
      )}

      {error && (
        <div className="mb-6 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-200">
          {error}
        </div>
      )}

      {!loading && (
        <>
          {uploadTemplates.length > 0 && !q.trim() && (
            <section className="mb-6 md:mb-10">
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-violet-600 dark:text-violet-400">
                Your uploads ({uploadTemplates.length.toLocaleString("en-US")})
              </p>
              <div className="meme-grid">
                {uploadTemplates.map((t) => (
                  <TemplateCard key={t.id} t={t} onOpen={open} />
                ))}
              </div>
            </section>
          )}

          {!q.trim() &&
            sortFaces(faceDefs.filter((f) => f.enabled && f.id !== "all"))
              .map((f) => {
                if (faceFilter !== "all" && faceFilter !== f.id) return null;
                const list = applyFaceFilter(featuredByFace.get(f.id) || []);
                if (!list.length) return null;
                const tone = "text-violet-600 dark:text-violet-400";
                return (
                  <section key={f.id} className="mb-6 md:mb-10">
                    <p
                      className={`mb-3 text-xs font-semibold uppercase tracking-[0.2em] ${tone}`}
                    >
                      {f.label} blanks ({list.length.toLocaleString("en-US")})
                    </p>
                    <div className="meme-grid">
                      {list.slice(0, faceFilter === "all" ? 24 : 200).map((tpl) => (
                        <TemplateCard key={tpl.id} t={tpl} onOpen={open} />
                      ))}
                    </div>
                  </section>
                );
              })}

          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-gray-500 dark:text-white/45">
            {q.trim()
              ? `${filtered.length.toLocaleString("en-US")} matches`
              : faceFilter !== "all"
                ? `${rest.length.toLocaleString("en-US")} more ${
                    faceDefs.find((f) => f.id === faceFilter)?.label || faceFilter
                  }`
                : `${rest.length} more templates`}
          </p>
          <div className="meme-grid">
            {(q.trim() ? filtered : rest).map((t) => (
              <TemplateCard key={t.id} t={t} onOpen={open} />
            ))}
          </div>
        </>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm dark:bg-black/80 md:items-center md:p-6"
          style={{ overscrollBehaviorX: "none", touchAction: "pan-y" }}
        >
          <div className="flex h-[100dvh] max-h-[100dvh] w-full max-w-5xl flex-col overflow-hidden bg-white text-gray-900 dark:bg-[#0f0d17] dark:text-white md:h-auto md:max-h-[90svh] md:rounded-3xl md:border md:border-black/10 md:shadow-2xl dark:md:border-white/10">
            <div className="flex items-center justify-between gap-2 border-b border-black/10 px-3 py-2 dark:border-white/10 md:px-6 md:py-3">
              <div className="min-w-0">
                <div className="truncate text-base font-bold md:text-lg">{editorHeading}</div>
                <div className="text-xs text-gray-500 dark:text-white/45">
                  {templateIndex >= 0
                    ? `${(templateIndex + 1).toLocaleString("en-US")}/${filtered.length.toLocaleString("en-US")}`
                    : selected.id}
                  {` · ${boxes.length} caption${boxes.length === 1 ? "" : "s"}`}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
                <button
                  type="button"
                  onClick={() => goTemplate(-1)}
                  className="hidden h-11 min-w-11 items-center justify-center gap-0.5 rounded-xl border border-black/10 bg-black/5 px-2 text-sm font-bold text-gray-700 hover:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10 md:inline-flex md:h-auto md:min-w-0 md:rounded-full md:border-black/10 md:bg-transparent md:p-2 md:text-gray-500 dark:md:border-white/10 dark:md:text-white/60"
                  aria-label="Previous template"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => goTemplate(1)}
                  className="hidden h-11 min-w-11 items-center justify-center gap-0.5 rounded-xl border border-black/10 bg-black/5 px-2 text-sm font-bold text-gray-700 hover:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10 md:inline-flex md:h-auto md:min-w-0 md:rounded-full md:border-black/10 md:bg-transparent md:p-2 md:text-gray-500 dark:md:border-white/10 dark:md:text-white/60"
                  aria-label="Next template"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={copyShareLink}
                  className="hidden h-11 min-w-11 items-center justify-center rounded-xl border border-black/10 bg-black/5 text-gray-700 hover:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10 md:inline-flex md:h-auto md:min-w-0 md:rounded-full md:border-black/10 md:bg-transparent md:p-2 md:text-gray-500 dark:md:border-white/10 dark:md:text-white/60"
                  aria-label="Copy deep link"
                  title="Copy deep link"
                >
                  {linkCopied ? (
                    <Check className="h-5 w-5 text-violet-600 dark:text-violet-400" />
                  ) : (
                    <Link2 className="h-5 w-5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!brandOn) reenableBrand();
                    else setBrandPrompt(true);
                  }}
                  className={`hidden items-center gap-1.5 rounded-full border px-3 py-2 text-[11px] font-semibold hover:bg-black/5 dark:hover:bg-white/10 md:inline-flex ${
                    brandOn
                      ? "border-black/10 text-gray-600 dark:border-white/10 dark:text-white/60"
                      : "border-amber-500/40 text-amber-600 dark:text-amber-300"
                  }`}
                  aria-label={
                    brandOn ? "Disable watermark (password)" : "Watermark off — click to turn on"
                  }
                  title={
                    brandOn
                      ? "Turn off watermark (password)"
                      : "Watermark off — click to turn on"
                  }
                >
                  {brandOn ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <LockOpen className="h-4 w-4" />
                  )}
                  {brandOn ? "WM on" : "WM off"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    if (typeof window !== "undefined") {
                      window.history.replaceState(null, "", "/memes");
                    }
                  }}
                  className="inline-flex h-11 items-center justify-center gap-1 rounded-xl border border-black/10 bg-black/5 px-2.5 text-sm font-bold text-gray-800 hover:bg-black/10 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/20 md:h-auto md:rounded-full md:border-black/10 md:bg-transparent md:p-2 md:text-gray-500 dark:md:border-white/10 dark:md:text-white/60"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                  <span className="text-xs md:hidden">Close</span>
                </button>
              </div>
            </div>

            {faceVariants.length > 0 && (
              <FacePicker
                variants={faceVariants}
                currentFace={currentFace}
                onPick={switchSelectedFace}
              />
            )}

            <div className="grid min-h-0 flex-1 gap-0 overflow-y-auto md:grid-cols-2">
              <div className="flex items-center justify-center bg-gray-100 p-2 dark:bg-black/40 md:p-8">
                <div className="relative mx-auto w-fit max-w-full md:w-full md:max-w-md">
                  {imgLoading && (
                    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-xl bg-black/30">
                      <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
                    </div>
                  )}
                  <div className="relative">
                    <MemeStage
                      blankUrl={selected.blank}
                      boxes={boxes}
                      texts={texts}
                      activeIndex={activeBox}
                      onActiveChange={(i) => setActiveBox(i < 0 ? activeBox : i)}
                      onBoxesChange={setBoxes}
                      swipeEnabled={false}
                    />
                    {brandOn && (
                      <>
                        <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-20 text-[8px] font-medium text-white/30 drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]">
                          {WATERMARK}
                        </span>
                        {wmUser ? (
                          <span className="pointer-events-none absolute right-1.5 top-1.5 z-20 text-[8px] font-medium text-white/30 drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]">
                            @{wmUser.replace(/^@/, "")}
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>
                  <p className="mt-2 hidden text-center text-[11px] text-gray-500 dark:text-white/40 md:block">
                    Drag boxes to move/resize · arrows change face · captions
                    auto-saved
                    {!brandOn ? " · watermark off" : ""}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-black/10 px-3 pb-4 pt-2 dark:border-white/10 md:gap-4 md:border-l md:border-t-0 md:p-6">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/45">
                    Captions
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={removeBox}
                      disabled={boxes.length <= 1}
                      className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-black/10 bg-black/5 px-3.5 py-1.5 text-sm font-semibold text-gray-700 disabled:opacity-40 hover:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10 md:min-h-0 md:border-black/10 md:bg-transparent md:px-2.5 md:text-xs dark:md:border-white/10"
                    >
                      <Minus className="h-3.5 w-3.5" />
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={addBox}
                      disabled={boxes.length >= 8}
                      className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-violet-500/40 bg-violet-500/10 px-3.5 py-1.5 text-sm font-semibold text-violet-700 disabled:opacity-40 hover:bg-violet-500/20 dark:text-violet-300 md:min-h-0 md:border-violet-500/30 md:px-2.5 md:text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                {boxes.map((box, i) => (
                  <label
                    key={box.id}
                    className={`flex items-center gap-2 rounded-xl border p-1.5 md:block md:rounded-2xl md:p-3 ${
                      i === activeBox
                        ? "border-violet-500/50 bg-violet-500/[0.06]"
                        : "border-black/10 bg-transparent dark:border-white/10"
                    }`}
                    onClick={() => setActiveBox(i)}
                  >
                    <span className="mb-1.5 hidden text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/45 md:block">
                      {box.label || `Line ${i + 1}`}
                    </span>
                    <span className="w-[3.25rem] shrink-0 text-[10px] font-bold uppercase leading-tight tracking-wider text-gray-500 dark:text-white/50 md:hidden">
                      {box.label || `Line ${i + 1}`}
                    </span>
                    <textarea
                      value={texts[i] || ""}
                      onChange={(e) => setTextAt(i, e.target.value)}
                      onFocus={() => setActiveBox(i)}
                      rows={1}
                      placeholder={(box.label || `Caption ${i + 1}`).toUpperCase()}
                      className="min-h-11 w-full min-w-0 flex-1 resize-none rounded-lg border border-black/15 bg-black/[0.03] px-3 py-2 text-base uppercase text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/25 dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder:text-white/35 md:min-h-[4.5rem] md:rounded-xl md:text-sm"
                      style={{ textTransform: "uppercase" }}
                      autoCapitalize="characters"
                      spellCheck={false}
                    />
                  </label>
                ))}

                {boxes[activeBox] && (
                  <label className="block">
                    <span className="mb-1.5 flex items-center justify-between text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-white/45">
                      <span>Font size</span>
                      <span className="text-gray-500 dark:text-white/50">
                        {Math.round((boxes[activeBox].fontScale ?? 1) * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={boxes[activeBox].fontScale ?? 1}
                      onChange={(e) => setFontScale(Number(e.target.value))}
                      className="w-full accent-violet-600"
                    />
                  </label>
                )}

                <div className="hidden flex-col gap-2 pt-2 md:flex">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      onClick={download}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-violet-600 px-4 py-3 text-sm font-semibold text-white shadow-[0_0_18px_rgba(124,58,237,0.3)] transition hover:bg-violet-500"
                    >
                      <ImageIcon className="h-4 w-4" />
                      Download image
                    </button>
                    <button
                      type="button"
                      onClick={copyImage}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border border-black/10 bg-black/5 px-4 py-3 text-sm font-semibold text-gray-700 transition hover:bg-black/10 hover:text-gray-900 dark:border-white/15 dark:bg-white/5 dark:text-white/80 dark:hover:bg-white/10 dark:hover:text-white"
                    >
                      {copied ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <ClipboardCopy className="h-4 w-4" />
                      )}
                      {copied ? copyMsg : "Copy image"}
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void shareToX()}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border border-black/10 bg-black/5 px-4 py-3 text-sm font-semibold text-gray-800 transition hover:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white/85 dark:hover:bg-white/10"
                    >
                      <span className="text-base leading-none">𝕏</span>
                      Share X
                    </button>
                    <button
                      type="button"
                      onClick={() => void shareToTG()}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border border-[#2AABEE]/40 bg-[#2AABEE]/10 px-4 py-3 text-sm font-semibold text-[#168acd] transition hover:bg-[#2AABEE]/20 dark:text-[#7fd0f5] dark:hover:bg-[#2AABEE]/25"
                    >
                      <Send className="h-4 w-4" />
                      Share TG
                    </button>
                  </div>
                  <MemeHandoffPrompt
                    made={memeMade}
                    busy={handoffBusy}
                    error={handoffErr}
                    onPick={(t) => void handoffMeme(t)}
                  />
                </div>
              </div>
            </div>

            {/* Mobile: prompt right after the meme is downloaded / copied / shared */}
            {memeMade && (
            <div className="border-t border-black/10 px-3 py-2 dark:border-white/10 md:hidden">
              <MemeHandoffPrompt
                made={memeMade}
                busy={handoffBusy}
                error={handoffErr}
                onPick={(t) => void handoffMeme(t)}
                compact
              />
            </div>
            )}

            {/* Mobile: sticky action bar so Download / Copy / Share are always reachable */}
            <div
              className="shrink-0 border-t border-black/10 bg-white/95 px-3 pt-1.5 backdrop-blur dark:border-white/10 dark:bg-[#0f0d17]/95 md:hidden"
              style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
            >
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={download}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-violet-600 px-3 text-base font-bold text-white active:bg-violet-500"
                >
                  <Download className="h-5 w-5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={copyImage}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-black/15 bg-black/5 px-3 text-base font-semibold text-gray-800 active:bg-black/10 dark:border-white/25 dark:bg-white/10 dark:text-white dark:active:bg-white/20"
                >
                  {copied ? (
                    <Check className="h-5 w-5 text-violet-600 dark:text-violet-400" />
                  ) : (
                    <ClipboardCopy className="h-5 w-5" />
                  )}
                  {copied ? copyMsg : "Copy"}
                </button>
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => goTemplate(-1)}
                  className="inline-flex min-h-11 items-center justify-center gap-0.5 rounded-xl border border-black/10 bg-black/5 text-sm font-semibold text-gray-700 active:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white dark:active:bg-white/15"
                  aria-label="Previous template"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Prev
                </button>
                <button
                  type="button"
                  onClick={() => goTemplate(1)}
                  className="inline-flex min-h-11 items-center justify-center gap-0.5 rounded-xl border border-black/10 bg-black/5 text-sm font-semibold text-gray-700 active:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white dark:active:bg-white/15"
                  aria-label="Next template"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void shareToX()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-black/5 text-sm font-semibold text-gray-800 active:bg-black/10 dark:border-white/15 dark:bg-white/5 dark:text-white/85 dark:active:bg-white/15"
                >
                  <span className="text-base leading-none">𝕏</span>
                  Share
                </button>
                <button
                  type="button"
                  onClick={() => void shareToTG()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#2AABEE]/50 bg-[#2AABEE]/10 text-sm font-semibold text-[#168acd] active:bg-[#2AABEE]/25 dark:text-[#bfe6fa] dark:bg-[#2AABEE]/20"
                >
                  <Send className="h-4 w-4" />
                  TG
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {brandPrompt && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-black/10 bg-white p-5 text-gray-900 shadow-2xl dark:border-white/10 dark:bg-[#151221] dark:text-white">
            <h2 className="text-base font-bold">Disable watermark</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-white/55">
              Password turns off the sol.new/memes + @user marks on export.
            </p>
            <input
              type="password"
              value={brandPw}
              onChange={(e) => setBrandPw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void tryUnlockBrandOff();
              }}
              placeholder="Password"
              autoFocus
              className="mt-4 w-full rounded-xl border border-black/15 bg-black/[0.03] px-3 py-2.5 text-sm text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/25 dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder:text-white/35"
            />
            {brandErr && (
              <p className="mt-2 text-xs font-medium text-red-400">{brandErr}</p>
            )}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setBrandPrompt(false);
                  setBrandPw("");
                  setBrandErr("");
                }}
                className="flex-1 rounded-xl border border-black/10 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-black/5 dark:border-white/10 dark:text-white/80 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void tryUnlockBrandOff()}
                className="flex-1 rounded-xl bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-500"
              >
                Unlock
              </button>
            </div>
          </div>
        </div>
      )}

      {saveSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Save meme"
          data-testid="meme-save-sheet"
          className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm md:items-center md:p-6"
          onClick={closeSaveSheet}
        >
          <div
            className="w-full max-w-md rounded-t-3xl border border-black/10 bg-white p-4 text-gray-900 shadow-2xl dark:border-white/10 dark:bg-[#151221] dark:text-white md:rounded-3xl"
            style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-center text-base font-bold">Long-press image to Save or Copy</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={saveSheet.url}
              alt="Your finished meme"
              className="mx-auto mt-3 max-h-[60vh] w-auto max-w-full rounded-xl"
              style={{ WebkitTouchCallout: "default" }}
            />
            <button
              type="button"
              onClick={closeSaveSheet}
              className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-violet-600 px-4 text-base font-bold text-white active:bg-violet-500"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
    </div>
  );
}

function MemeHandoffPrompt({
  made,
  busy,
  error,
  onPick,
  compact,
}: {
  made: boolean;
  busy: MemeHandoffTarget | null;
  error: string;
  onPick: (t: MemeHandoffTarget) => void;
  compact?: boolean;
}) {
  return (
    <div
      data-testid="meme-handoff"
      data-made={made ? "true" : "false"}
      className={
        "rounded-2xl border p-3 transition " +
        (made
          ? "border-violet-500/50 bg-violet-500/10 ring-2 ring-violet-500/20"
          : "border-violet-500/25 bg-violet-500/[0.06]")
      }
    >
      <p className="text-sm font-semibold text-gray-900 dark:text-white">
        {made ? "Meme ready! " : ""}Turn this meme into an NFT or Token?
      </p>
      {!compact && (
        <p className="mt-0.5 text-xs text-gray-500 dark:text-white/50">
          Your meme and a suggested name are carried over — no re-upload needed.
        </p>
      )}
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onPick("nft")}
          disabled={busy !== null}
          data-testid="meme-make-nft"
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 text-sm font-semibold text-white shadow-[0_0_18px_rgba(124,58,237,0.3)] transition hover:bg-violet-500 disabled:opacity-60"
        >
          {busy === "nft" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Make NFT
        </button>
        <button
          type="button"
          onClick={() => onPick("token")}
          disabled={busy !== null}
          data-testid="meme-launch-token"
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-violet-500/50 bg-white px-3 py-2 text-sm font-semibold text-violet-700 transition hover:bg-violet-500/10 disabled:opacity-60 dark:bg-transparent dark:text-violet-300"
        >
          {busy === "token" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
          Launch Token
        </button>
      </div>
      {error && <p className="mt-2 text-xs font-medium text-red-500">{error}</p>}
    </div>
  );
}

function TemplateCard({
  t,
  onOpen,
}: {
  t: Template;
  onOpen: (t: Template) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(t)}
      className="group overflow-hidden rounded-2xl border border-black/10 bg-white text-left text-gray-900 shadow-sm transition hover:-translate-y-0.5 hover:border-violet-500/50 hover:shadow-[0_0_40px_-12px_rgba(124,58,237,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50 dark:border-white/10 dark:bg-[#0f0d17] dark:text-white"
    >
      <div className="relative aspect-square overflow-hidden bg-gray-100 dark:bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={t.blank}
          alt={prettyMemeName(t.id, t.name)}
          loading="lazy"
          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
        />
        {(() => {
          const isToly =
            t.tag === "Toly" ||
            t.id.toLowerCase().includes("toly") ||
            (t.keywords || []).some((k) => k.toLowerCase() === "toly");
          const label =
            t.tag === "Upload"
              ? "Upload"
              : isToly
                ? "Toly"
                : t.tag === "Original" || t.source === "memegen"
                  ? "Original"
                  : t.tag || "Original";
          const cls =
            label === "Toly"
              ? "bg-violet-600/90 text-white"
              : label === "Upload"
                ? "bg-sky-400/90 text-black"
                : "bg-white/90 text-black";
          return (
            <span
              className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${cls}`}
            >
              {label}
            </span>
          );
        })()}
      </div>
      <div className="border-t border-black/5 px-2.5 py-2 dark:border-white/5 md:px-3 md:py-2.5">
        <div className="truncate text-sm font-semibold">{prettyMemeName(t.id, t.name)}</div>
        <div className="hidden truncate text-[11px] text-gray-500 dark:text-white/40 md:block">{t.id}</div>
      </div>
    </button>
  );
}
