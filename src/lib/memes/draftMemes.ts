/** Persist caption drafts so mobile back/forward or accidental nav doesn't wipe work. */

const KEY = "memes.drafts.v1";
const MAX_DRAFTS = 80;

export type MemeDraft = {
  texts: string[];
  /** optional saved box layout */
  boxes?: unknown[];
  updatedAt: number;
};

type Store = Record<string, MemeDraft>;

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const data = JSON.parse(raw) as Store;
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store) {
  try {
    // prune oldest if huge
    const entries = Object.entries(store);
    if (entries.length > MAX_DRAFTS) {
      entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
      store = Object.fromEntries(entries.slice(0, MAX_DRAFTS));
    }
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* quota / private mode */
  }
}

export function loadDraft(templateId: string): MemeDraft | null {
  if (!templateId || templateId.startsWith("upload-")) return null;
  const d = readStore()[templateId];
  if (!d || !Array.isArray(d.texts)) return null;
  return d;
}

export function saveDraft(
  templateId: string,
  texts: string[],
  boxes?: unknown[],
) {
  if (!templateId || templateId.startsWith("upload-")) return;
  // skip empty
  if (!texts.some((t) => (t || "").trim())) {
    clearDraft(templateId);
    return;
  }
  const store = readStore();
  store[templateId] = {
    texts: texts.map((t) => (t || "").toUpperCase()),
    boxes,
    updatedAt: Date.now(),
  };
  writeStore(store);
}

export function clearDraft(templateId: string) {
  if (!templateId) return;
  const store = readStore();
  if (!(templateId in store)) return;
  delete store[templateId];
  writeStore(store);
}
