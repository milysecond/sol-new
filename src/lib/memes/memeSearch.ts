/**
 * Ranked, forgiving meme search.
 *
 * People search by describing a meme ("old man smiling through pain",
 * "dog in burning room", "man in black turtleneck"), so we tokenize,
 * drop filler words, lightly stem, expand synonyms and score each
 * template across its title/aliases (strong), keywords (medium) and a
 * visual description (weak). Exact/phrase matches still rank first.
 * Face names in the query (toly, elon, cz, …) filter to that face.
 */
import { CORE_TITLES, SEARCH_ALIASES, prettyMemeName, splitMemeId } from "./memeLabels";
import { getMemeDescription } from "./memeDescriptions";

type SearchableTemplate = {
  id: string;
  name?: string;
  tag?: string;
  keywords?: string[];
  featured?: boolean;
};

/** Query words that mean a face pack → face id */
const FACE_WORDS: Record<string, string> = {
  toly: "toly",
  anatoly: "toly",
  yakovenko: "toly",
  elon: "elon",
  musk: "elon",
  bezos: "bezos",
  jensen: "jensen",
  zuck: "zuck",
  zuckerberg: "zuck",
  sal: "sal",
  ansem: "ansem",
  mert: "mert",
  jackma: "jackma",
  frank: "frank",
  trump: "trump",
  vlad: "vlad",
  armani: "armani",
  vibhu: "vibhu",
  cz: "cz",
  changpeng: "cz",
  original: "original",
  originals: "original",
  blank: "original",
};

const FACE_IDS = Array.from(new Set(Object.values(FACE_WORDS))).filter((f) => f !== "original");

const STOP = new Set(
  (
    "a an the of and or to for in on at with by from into onto as is are was were be been being am " +
    "it its it's this that these those there here who whom which what when where why how " +
    "his her hers their them they he she him i me my we us our you your some any one ones " +
    "very really just so too also then than while about over under up down out off " +
    "meme memes template templates image images photo photos pic pics gif find show search " +
    "someone somebody something thing things kind sort type looks seems has have had having " +
    "does did do doing being get gets got"
  ).split(" "),
);
const SYNONYM_GROUPS: string[][] = [
  ["guy", "man", "men", "dude", "bloke", "gentleman", "male", "bro", "dad", "father"],
  ["girl", "woman", "women", "lady", "female", "gal", "chick", "wife", "girlfriend"],
  ["kid", "child", "baby", "toddler", "boy", "son"],
  ["old", "elderly", "grandpa", "grandma", "senior", "aged", "grey", "gray", "white hair"],
  ["laugh", "lol", "lmao", "haha", "hilarious", "funny", "giggle"],
  ["cry", "sad", "tear", "sob", "weep", "upset", "depressed", "lonely", "disappointed"],
  ["angry", "mad", "rage", "furious", "yell", "scream", "shout", "argue", "argument"],
  ["fire", "burn", "flame", "blaze", "inferno"],
  ["dog", "doggo", "pupper", "puppy", "shiba", "doge", "pup"],
  ["cat", "kitty", "kitten"],
  ["money", "cash", "dollar", "rich", "paid", "pay", "financial"],
  ["turtleneck", "skivvy", "polo neck", "rollneck"],
  ["smile", "grin", "smirk", "smiling"],
  ["think", "ponder", "thought", "contemplat", "wonder", "smart", "clever"],
  ["look", "stare", "glance", "watch", "eye", "gaze", "see", "peek", "side eye"],
  ["point", "finger"],
  ["phone", "call", "telephone", "iphone", "cellphone"],
  ["happy", "joy", "glad", "excited", "cheer"],
  ["scared", "afraid", "fear", "nervous", "worried", "anxious", "panic", "sweat"],
  ["shock", "surprise", "stun", "wow", "omg"],
  ["news", "tv", "reporter", "interview", "television", "broadcast"],
  ["president", "potus", "politician", "politics"],
  ["car", "drive", "driver", "driving"],
  ["beard", "bearded"],
  ["glasses", "spectacles", "specs"],
  ["pain", "hurt", "agony", "suffer"],
  ["choice", "choose", "decision", "decide", "option", "dilemma"],
  ["drink", "beer", "wine", "booze", "cheers", "toast", "champagne"],
  ["deal", "offer", "trade", "negotiat"],
  ["fight", "slap", "hit", "punch"],
  ["sleep", "asleep", "nap", "bed"],
  ["stress", "tired", "exhausted", "overwhelm"],
  ["crypto", "bitcoin", "btc", "eth", "ethereum", "solana", "token"],
  ["apple", "iphone", "mac"],
  ["cartoon", "animated", "comic", "anime", "drawing"],
  ["pepe", "frog"],
  ["no", "nope", "reject", "refuse", "dislike"],
  ["yes", "approve", "like", "prefer"],
  ["computer", "laptop", "pc"],
  ["grave", "tombstone", "funeral", "cemetery"],
  ["astronaut", "space"],
  ["smoke", "cigarette", "smoking"],
  ["sign", "board", "poster"],
  ["popcorn", "movie", "cinema", "film"],
  ["pirate", "captain"],
  ["wrestler", "wrestling", "wwe"],
  ["suspicious", "skeptical", "doubt", "sus"],
];

/** Lower-case, unify separators, drop punctuation and apostrophes. */
function normText(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[_/·\-]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Light stemmer: plurals, -ing, -ed, trailing e. Same on both sides. */
export function stemWord(input: string): string {
  let w = input;
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length > 5) {
    w = w.slice(0, -3);
    if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
  } else if (w.endsWith("ed") && w.length > 4) {
    w = w.slice(0, -2);
    if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
  } else if (/(ss|x|ch|sh|z)es$/.test(w)) {
    w = w.slice(0, -2);
  } else if (w.endsWith("s") && !/(ss|us|is)$/.test(w)) {
    w = w.slice(0, -1);
  }
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

function stemsOf(text: string): string[] {
  return normText(text)
    .split(" ")
    .filter(Boolean)
    .map(stemWord);
}

/** stem → all stems in its synonym groups (excluding itself) */
const SYNONYMS: Map<string, Set<string>> = (() => {
  const m = new Map<string, Set<string>>();
  for (const group of SYNONYM_GROUPS) {
    const stems = group.map((g) => stemsOf(g).join(" "));
    for (const s of stems) {
      if (!m.has(s)) m.set(s, new Set());
      for (const o of stems) if (o !== s) m.get(s)!.add(o);
    }
  }
  return m;
})();

type Prepared = {
  strongWords: Set<string>;
  midWords: Set<string>;
  weakWords: Set<string>;
  strongText: string; // normalized title/name/aliases/id
  allText: string; // normalized everything
  titleText: string;
  core: string;
  idFace: string | null;
};

const cache = new Map<string, Prepared>();

function aliasesForCore(core: string): string[] {
  const out: string[] = [];
  for (const [phrase, cores] of Object.entries(SEARCH_ALIASES)) {
    if (cores.includes(core)) out.push(phrase);
  }
  return out;
}

function idFaceOf(id: string): string | null {
  const lower = (id || "").toLowerCase();
  for (const f of FACE_IDS) if (lower.startsWith(f + "-")) return f;
  return null;
}

function prepare(t: SearchableTemplate): Prepared {
  const key = `${t.id}|${t.name || ""}|${(t.keywords || []).length}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const idFace = idFaceOf(t.id);
  let { core } = splitMemeId(t.id);
  if (idFace && core === t.id.toLowerCase()) core = t.id.toLowerCase().slice(idFace.length + 1);
  const title = CORE_TITLES[core] || "";
  const pretty = prettyMemeName(t.id, t.name);
  const strongParts = [title, pretty, t.name || "", core, ...aliasesForCore(core)];
  const midParts = [t.tag || "", ...(t.keywords || [])];
  const desc = getMemeDescription(core);
  const toSet = (parts: string[]) => new Set(parts.flatMap(stemsOf));
  const strongText = normText(strongParts.join(" | "));
  const p: Prepared = {
    strongWords: toSet(strongParts),
    midWords: toSet(midParts),
    weakWords: toSet([desc]),
    strongText,
    allText: normText([t.id, ...strongParts, ...midParts, desc].join(" | ")),
    titleText: normText(title || pretty.replace(/^.*·\s*/, "") || t.name || core),
    core,
    idFace,
  };
  if (cache.size > 20000) cache.clear();
  cache.set(key, p);
  return p;
}

function wordHit(words: Set<string>, variants: string[]): number {
  let best = 0;
  for (const v of variants) {
    if (v.includes(" ")) continue; // multi-word synonyms handled via text
    if (words.has(v)) return 1;
    if (v.length >= 4) {
      for (const w of words) {
        if (w.length > v.length && w.startsWith(v)) {
          best = Math.max(best, 0.7);
          break;
        }
      }
    }
  }
  return best;
}

function tokenScore(p: Prepared, stem: string, syns: string[]): number {
  const primary = [stem];
  const strong = wordHit(p.strongWords, primary);
  const mid = wordHit(p.midWords, primary);
  const weak = wordHit(p.weakWords, primary);
  let s = Math.max(3 * strong, 2 * mid, 1 * weak);
  // legacy: raw substring of title/id/aliases (e.g. "pigeon", "homies")
  if (s === 0 && stem.length >= 3 && p.strongText.includes(stem)) s = 1.5;
  if (syns.length) {
    const multi = syns.filter((x) => x.includes(" "));
    const sStrong = wordHit(p.strongWords, syns);
    const sMid = wordHit(p.midWords, syns);
    const sWeak = Math.max(
      wordHit(p.weakWords, syns),
      multi.some((m) => p.allText.includes(m)) ? 1 : 0,
    );
    s = Math.max(s, 0.75 * Math.max(3 * sStrong, 2 * sMid, sWeak));
  }
  return s;
}

export type ParsedQuery = {
  raw: string;
  phrase: string; // normalized query without face words
  faces: string[];
  tokens: { stem: string; syns: string[] }[];
};

export function parseMemeQuery(q: string, ignoreFaces = false): ParsedQuery {
  let nq = normText(q).replace(/\bjack ma\b/g, "jackma").replace(/\bchangpeng zhao\b/g, "cz");
  const words = nq.split(" ").filter(Boolean);
  const faces: string[] = [];
  const rest: string[] = [];
  for (const w of words) {
    const f = FACE_WORDS[w];
    if (f && !ignoreFaces) faces.push(f);
    else rest.push(w);
  }
  const phrase = rest.join(" ");
  const seen = new Set<string>();
  const tokens: { stem: string; syns: string[] }[] = [];
  for (const w of rest) {
    if (STOP.has(w) || w.length < 2) continue;
    const stem = stemWord(w);
    if (seen.has(stem)) continue;
    seen.add(stem);
    tokens.push({ stem, syns: Array.from(SYNONYMS.get(stem) || []) });
  }
  nq = phrase;
  return { raw: q, phrase: nq, faces: Array.from(new Set(faces)), tokens };
}

export type ScoredTemplate<T> = { t: T; score: number; hits: number };

/**
 * Rank templates for a free-text query. Returns only matches, best first.
 * `faceOf` lets callers use their face catalog (KV prefixes); defaults to id prefix.
 */
export function rankMemeSearch<T extends SearchableTemplate>(
  list: T[],
  q: string,
  faceOf?: (t: T) => string,
): T[] {
  return scoreMemeSearch(list, q, faceOf).map((x) => x.t);
}

export function scoreMemeSearch<T extends SearchableTemplate>(
  list: T[],
  q: string,
  faceOf?: (t: T) => string,
  ignoreFaces = false,
): ScoredTemplate<T>[] {
  const pq = parseMemeQuery(q, ignoreFaces);
  if (!normText(q)) return list.map((t) => ({ t, score: 0, hits: 0 }));
  const getFace = (t: T, p: Prepared) => (faceOf ? faceOf(t) : p.idFace || "original");

  const prepared = list.map((t) => prepare(t));
  const n = pq.tokens.length;
  const phrase = pq.phrase;
  const results: (ScoredTemplate<T> & { idx: number; orig: boolean })[] = [];

  if (!n && !phrase) {
    // Only face words ("toly", "cz", "original")
    list.forEach((t, i) => {
      const f = getFace(t, prepared[i]);
      if (pq.faces.includes(f)) results.push({ t, score: t.featured ? 1 : 0, hits: 1, idx: i, orig: false });
    });
    if (results.length) return results.map(({ t, score, hits }) => ({ t, score, hits }));
    // face word with no templates (e.g. "blank") → search it as plain text
    return scoreMemeSearch(list, q, faceOf, true);
  }

  // Per-token scores + document frequency for IDF
  const tokScores: number[][] = prepared.map((p) => pq.tokens.map((tk) => tokenScore(p, tk.stem, tk.syns)));
  const df = pq.tokens.map((_, j) => tokScores.reduce((c, row) => c + (row[j] > 0 ? 1 : 0), 0));
  const N = Math.max(1, list.length);
  const idf = df.map((d) => 1 + Math.log(N / (1 + d)));
  const required = n <= 2 ? n : Math.ceil(n / 2);

  list.forEach((t, i) => {
    const p = prepared[i];
    const row = tokScores[i];
    let hits = 0;
    let score = 0;
    row.forEach((s, j) => {
      if (s > 0) {
        hits++;
        score += s * idf[j];
      }
    });
    let phraseHit = false;
    if (phrase.length >= 2) {
      if (p.titleText === phrase) {
        score += 60;
        phraseHit = true;
      } else if (p.strongText.includes(phrase)) {
        score += 30;
        phraseHit = true;
      } else if (phrase.length >= 4 && p.allText.includes(phrase)) {
        score += 12;
        phraseHit = true;
      }
    }
    if (!phraseHit && (n === 0 || hits < required)) return;
    // reward covering more of the query
    if (n) score *= 0.5 + 0.5 * (hits / n);
    results.push({ t, score, hits, idx: i, orig: getFace(t, p) === "original" });
  });

  let out = results;
  if (pq.faces.length) {
    const withFace = out.filter((r) => pq.faces.includes(getFace(r.t, prepared[r.idx])));
    if (withFace.length) out = withFace;
  }
  // Drop the long tail: weak partial matches far below the best hit
  if (out.length) {
    const best = Math.max(...out.map((r) => r.score));
    const floor = best * (n >= 2 || phrase.includes(" ") ? 0.3 : 0.15);
    out = out.filter((r) => r.score >= floor);
  }
  out.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.orig) - Number(a.orig) ||
      Number(Boolean(b.t.featured)) - Number(Boolean(a.t.featured)) ||
      a.idx - b.idx,
  );
  return out.map(({ t, score, hits }) => ({ t, score, hits }));
}

/** Boolean wrapper kept for callers that only filter. */
export function matchesMemeQuery(t: SearchableTemplate, q: string): boolean {
  return scoreMemeSearch([t], q).length > 0;
}
