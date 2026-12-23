/**
 * Face packs for memes API + UI filter chips.
 * Canonical list lives in Cloudflare KV (MEMES_KV key "faces").
 * This file is the seed / local fallback.
 */

export type FaceDef = {
  /** query value: face=toly */
  id: string;
  /** UI label */
  label: string;
  /** tag on templates (Toly, Elon, …) */
  tag: string;
  /** id prefixes that map to this face */
  prefixes: string[];
  /** chip accent when selected */
  color: string;
  /** show in primary filter row */
  enabled: boolean;
  order: number;
};

/** Built-in catalog — also seeded into KV */
export const DEFAULT_FACES: FaceDef[] = [
  {
    id: "all",
    label: "All",
    tag: "",
    prefixes: [],
    color: "white",
    enabled: true,
    order: 0,
  },
  {
    id: "original",
    label: "Original",
    tag: "Original",
    prefixes: [],
    color: "sky",
    enabled: true,
    order: 1,
  },
  {
    id: "toly",
    label: "Toly",
    tag: "Toly",
    prefixes: ["toly-"],
    color: "lime",
    enabled: true,
    order: 2,
  },
  {
    id: "elon",
    label: "Elon",
    tag: "Elon",
    prefixes: ["elon-"],
    color: "violet",
    enabled: true,
    order: 3,
  },
  {
    id: "bezos",
    label: "Bezos",
    tag: "Bezos",
    prefixes: ["bezos-"],
    color: "amber",
    enabled: true,
    order: 4,
  },
  {
    id: "jensen",
    label: "Jensen",
    tag: "Jensen",
    prefixes: ["jensen-"],
    color: "emerald",
    enabled: true,
    order: 5,
  },
  {
    id: "zuck",
    label: "Zuck",
    tag: "Zuck",
    prefixes: ["zuck-"],
    color: "blue",
    enabled: true,
    order: 6,
  },
  {
    id: "sal",
    label: "Sal",
    tag: "Sal",
    prefixes: ["sal-"],
    color: "rose",
    enabled: true,
    order: 7,
  },
  {
    id: "ansem",
    label: "Ansem",
    tag: "Ansem",
    prefixes: ["ansem-"],
    color: "orange",
    enabled: true,
    order: 8,
  },
  {
    id: "mert",
    label: "Mert",
    tag: "Mert",
    prefixes: ["mert-"],
    color: "cyan",
    enabled: true,
    order: 9,
  },
  {
    id: "jackma",
    label: "Jack Ma",
    tag: "JackMa",
    prefixes: ["jackma-"],
    color: "yellow",
    enabled: true,
    order: 10,
  },
  {
    id: "frank",
    label: "Frank",
    tag: "Frank",
    prefixes: ["frank-"],
    color: "fuchsia",
    enabled: true,
    order: 11,
  },
  {
    id: "trump",
    label: "Trump",
    tag: "Trump",
    prefixes: ["trump-"],
    color: "red",
    enabled: true,
    order: 12,
  },
  {
    id: "vlad",
    label: "Vlad",
    tag: "Vlad",
    prefixes: ["vlad-"],
    color: "indigo",
    enabled: true,
    order: 13,
  },
  {
    id: "armani",
    label: "Armani",
    tag: "Armani",
    prefixes: ["armani-"],
    color: "teal",
    enabled: true,
    order: 14,
  },
  {
    id: "vibhu",
    label: "Vibhu",
    tag: "Vibhu",
    prefixes: ["vibhu-"],
    color: "purple",
    enabled: true,
    order: 15,
  },
  {
    id: "cz",
    label: "CZ",
    tag: "CZ",
    prefixes: ["cz-"],
    color: "yellow",
    enabled: true,
    order: 16,
  },
  {
    id: "raj",
    label: "Raj",
    tag: "Raj",
    prefixes: ["raj-"],
    color: "blue",
    enabled: true,
    order: 17,
  },
  {
    id: "lily",
    label: "Lily",
    tag: "Lily",
    prefixes: ["lily-"],
    color: "blue",
    enabled: true,
    order: 18,
  },
  {
    id: "alessandro",
    label: "Alessandro",
    tag: "Alessandro",
    prefixes: ["alessandro-"],
    color: "pink",
    enabled: true,
    order: 19,
  },
  {
    id: "dean",
    label: "Dean",
    tag: "Dean",
    prefixes: ["dean-"],
    color: "green",
    enabled: true,
    order: 20,
  },
  {
    id: "matthew",
    label: "Matthew",
    tag: "Matthew",
    prefixes: ["matthew-"],
    color: "stone",
    enabled: true,
    order: 21,
  },
  {
    id: "glow",
    label: "Glow",
    tag: "Glow",
    prefixes: ["glow-"],
    color: "sky",
    enabled: true,
    order: 22,
  },
  {
    id: "stonky",
    label: "Stonky",
    tag: "Stonky",
    prefixes: ["stonky-"],
    color: "teal",
    enabled: true,
    order: 23,
  },
  {
    id: "bonk",
    label: "Bonk",
    tag: "Bonk",
    prefixes: ["bonk-"],
    color: "yellow",
    enabled: true,
    order: 24,
  },
  {
    id: "saylor",
    label: "Saylor",
    tag: "Saylor",
    prefixes: ["saylor-"],
    color: "slate",
    enabled: true,
    order: 25,
  },
  {
    id: "clavicular",
    label: "Clavicular",
    tag: "Clavicular",
    prefixes: ["clavicular-"],
    color: "zinc",
    enabled: true,
    order: 26,
  },
  {
    id: "serj",
    label: "Serj",
    tag: "Serj",
    prefixes: ["serj-"],
    color: "blue",
    enabled: true,
    order: 27,
  },
];

export const FACES_KV_KEY = "faces";

export type FacesCatalog = {
  version: number;
  updatedAt?: string;
  faces: FaceDef[];
};

export function defaultFacesCatalog(): FacesCatalog {
  return { version: 1, faces: DEFAULT_FACES };
}

/** Resolve face id for a template from id / tag / keywords */
export function detectFaceId(
  t: { id: string; tag?: string; keywords?: string[] },
  faces: FaceDef[] = DEFAULT_FACES,
): string {
  const id = (t.id || "").toLowerCase();
  const tag = (t.tag || "").toLowerCase();
  const kws = (t.keywords || []).map((k) => k.toLowerCase());
  const ranked = [...faces].filter((f) => f.id !== "all" && f.id !== "original").sort((a, b) => b.prefixes.join().length - a.prefixes.join().length);
  for (const f of ranked) {
    if (f.prefixes.some((p) => id.startsWith(p.toLowerCase()))) return f.id;
    if (tag && tag === f.tag.toLowerCase()) return f.id;
    if (kws.includes(f.id) || kws.includes(f.tag.toLowerCase())) return f.id;
  }
  return "original";
}

export function isFaceMatch(
  t: { id: string; tag?: string; keywords?: string[] },
  face: string,
  faces: FaceDef[] = DEFAULT_FACES,
): boolean {
  const f = (face || "all").toLowerCase();
  if (!f || f === "all") return true;
  const got = detectFaceId(t, faces);
  if (f === "original" || f === "non-toly") return got === "original";
  return got === f;
}

/** Anything that names a face: FaceDef (`id`/`label`) or a face-picker variant (`face`/`label`). */
export type SortableFace = {
  id?: string;
  face?: string;
  label?: string;
  name?: string;
};

function faceKey(f: SortableFace): string {
  return (f.id ?? f.face ?? "").trim().toLowerCase();
}

function faceLabel(f: SortableFace): string {
  return (f.label || f.name || f.id || f.face || "").trim();
}

/**
 * Display order for faces: "all" first, "original" second (when present),
 * then every other face A–Z by label (case-insensitive), falling back to id.
 * Returns a new array; the input is not mutated.
 */
export function sortFaces<T extends SortableFace>(faces: readonly T[]): T[] {
  const rank = (f: T) => {
    const k = faceKey(f);
    return k === "all" ? 0 : k === "original" ? 1 : 2;
  };
  return [...faces].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const byLabel = faceLabel(a).localeCompare(faceLabel(b), undefined, { sensitivity: "base" });
    if (byLabel !== 0) return byLabel;
    return faceKey(a).localeCompare(faceKey(b), undefined, { sensitivity: "base" });
  });
}
