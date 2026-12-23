/**
 * Human titles + search aliases so labels match what people type
 * ("pump it", "hide the pain harold") instead of slug names.
 */

const FACE_PREFIXES = [
  "toly",
  "elon",
  "bezos",
  "jensen",
  "zuck",
  "sal",
  "ansem",
  "mert",
  "jackma",
  "frank",
  "trump",
  "vlad",
  "armani",
  "vibhu",
  "cz",
  "raj",
  "lily",
  "alessandro",
  "dean",
  "matthew",
  "glow",
  "stonky",
  "bonk",
  "saylor",
  "clavicular",
];

const FACE_LABEL: Record<string, string> = {
  toly: "Toly",
  elon: "Elon",
  bezos: "Bezos",
  jensen: "Jensen",
  zuck: "Zuck",
  sal: "Sal",
  ansem: "Ansem",
  mert: "Mert",
  jackma: "Jack Ma",
  frank: "Frank",
  trump: "Trump",
  vlad: "Vlad",
  armani: "Armani",
  vibhu: "Vibhu",
  cz: "CZ",
  raj: "Raj",
  lily: "Lily",
  alessandro: "Alessandro",
  dean: "Dean",
  matthew: "Matthew",
  glow: "Glow",
  stonky: "Stonky",
  bonk: "Bonk",
  saylor: "Saylor",
  clavicular: "Clavicular",
};

/** Core id (no face prefix) → display title */
export const CORE_TITLES: Record<string, string> = {
  "tolydragon": "Toly Dragon",
  "tolycap": "Toly Cap",
  "good-guy-greg": "Good Guy Greg",
  "first-time": "First Time",
  "sad-keanu": "Sad Keanu",
  "white-guy-blinking": "White Guy Blinking",
  "crying-jordan": "Crying Jordan",
  "rdj-face-you-make": "Face You Make (Robert Downey Jr)",
  "saul-goodman": "Saul Goodman",
  "disgusted-gordon-ramsay": "Disgusted Gordon Ramsay",
  "walter-white": "Walter White",
  "the-rock-eyebrow": "The Rock Eyebrow",
  "annoyed-picard": "Annoyed Picard",
  "mr-bean": "Mr Bean",
  "steve-harvey-shocked": "Steve Harvey Shocked",
  "jackie-chan-confused": "Jackie Chan Confused",
  "you-dont-say": "You Don't Say",
  "el-risitas": "El Risitas",
  "giga-chad": "Giga Chad",
  "sponge-cake": "Sponge Cake",
  "shopkeeper": "Shopkeeper",
  "doofy": "Doofy",
  "shrug": "Shrug",
  "absolute-cinema": "Absolute Cinema",
  "aj-styles": "AJ Styles",
  "all-my-homies": "All My Homies",
  "always-has-been": "Always Has Been",
  "american-chopper": "American Chopper",
  "anakin-padme": "Anakin Padme",
  "ancient-aliens": "Ancient Aliens",
  "bar-stare": "Bar Stare",
  "batman-slap": "Batman Slapping Robin",
  believe: "Believe",
  "bernie-asking": "Bernie Asking",
  "bet-hes-thinking": "I Bet He's Thinking About Other Women",
  "borat-thumbs": "Borat Thumbs Up",
  "buff-doge-cheems": "Buff Doge vs Cheems",
  "chamath-pompass": "Chamath",
  "change-my-mind": "Change My Mind",
  "charlie-conspiracy": "Charlie Conspiracy",
  "clinton-monica": "Clinton Monica",
  "clown-makeup": "Clown Makeup",
  "cmon-do-something": "C'mon Do Something",
  "couple-bed": "Couple In Bed",
  "disappointed-black-guy": "Disappointed Black Guy",
  "disaster-girl": "Disaster Girl",
  "distracted-boyfriend": "Distracted Boyfriend",
  "domino-effect": "Domino Effect",
  "dr-evil": "Dr Evil",
  "drake-hotline": "Drake Hotline Bling",
  "expanding-brain": "Expanding Brain",
  "first-world-problems": "First World Problems",
  "flex-tape": "Flex Tape",
  "flex-tape-alt": "Flex Tape",
  "friendship-ended": "Friendship Ended",
  "futurama-fry": "Futurama Fry",
  "george-bush": "George Bush",
  "grandma-internet": "Grandma Finds The Internet",
  "grant-gustin": "Grant Gustin Over Grave",
  "grumpy-cat": "Grumpy Cat",
  "grus-plan": "Gru's Plan",
  "gus-fring": "Gus Fring",
  "hide-pain-harold": "Hide the Pain Harold",
  "hide-yo-kids": "Hide Yo Kids",
  "steve-jobs": "Steve Jobs",
  "honest-toly-farmer": "Honest Farmer",
  "im-the-captain-now": "I'm The Captain Now",
  "is-this-a-pigeon": "Is This A Pigeon",
  "joey-pointing": "Joey Pointing",
  "laughing-leo": "Laughing Leo",
  "leo-toast": "Leonardo DiCaprio Cheers",
  "look-at-me": "Look At Me",
  "look-up": "Look Up",
  "mark-cuban": "Mark Cuban",
  "marked-safe": "Marked Safe From",
  "megamind-peek": "Megamind Peeking",
  "mj-eth-popcorn": "MJ Popcorn",
  "mj-popcorn": "MJ Popcorn",
  "monkey-puppet": "Monkey Puppet",
  "no-yes": "No Yes",
  "oliver-queen-grave": "Oliver Queen Grave",
  "one-does-not-simply": "One Does Not Simply",
  "oprah-you-get-a": "Oprah You Get A",
  "panik-alt": "Panik Kalm Panik",
  "panik-kalm": "Panik Kalm Panik",
  "pawn-stars": "Pawn Stars",
  "potus-podium": "POTUS Podium",
  "roll-safe": "Roll Safe",
  "sad-pablo": "Sad Pablo Escobar",
  "scientist-myself": "I'm Something Of A Scientist Myself",
  "scooby-mask": "Scooby Doo Mask Reveal",
  screaming: "Screaming",
  "sleeping-shaq": "Sleeping Shaq",
  "smoke-stress": "Smoke Stress",
  "soldier-child": "Soldier Protecting Child",
  "spider-man-pointing": "Spider-Man Pointing",
  "straw-hat": "Straw Hat",
  "success-kid": "Success Kid",
  "sweeney-solana-au": "Sweeney Solana AU",
  "sweeney-solana-au-alt": "Sweeney Solana AU",
  "taken-phone": "Taken Phone",
  "the-rock-driving": "The Rock Driving",
  "they-dont-know": "They Don't Know",
  "theyre-same": "They're The Same Picture",
  "third-world-skeptical": "Skeptical Kid",
  "this-guy-fucks": "This Guy",
  "this-is-fine": "This Is Fine",
  "tom-hanks": "Tom Hanks",
  "trade-offer": "Trade Offer",
  "two-buttons": "Two Buttons",
  "two-guys-bus": "Two Guys On A Bus",
  "types-headaches": "Types Of Headaches",
  "vin-diesel-doomsday": "Vin Diesel",
  "who-killed-hannibal": "Who Killed Hannibal",
  "woman-yelling-cat": "Woman Yelling At Cat",
  "x-everywhere": "X Everywhere",
  "y-u-no": "Y U No",
  "yall-got-any": "Y'all Got Any More Of That",
  "yall-got-any-more": "Y'all Got Any More Of That",
  "interrogation": "Interrogation",
  "putin-desk": "Putin Desk",
  "unbothered": "Unbothered",
  "clinton-look": "Clinton Look",
  "bad-luck-brian": "Bad Luck Brian",
  "boardroom": "Boardroom Meeting",
  "whisper-goosebumps": "Whisper and Goosebumps",
  "trophy-if": "Trophy If I Had One",
  "pump-it": "Pump It",
  "yo-dawg": "Yo Dawg",
  yoda: "Yoda",
  "you-guys-are-getting-paid": "You Guys Are Getting Paid",
  "you-guys-paid-alt": "You Guys Are Getting Paid",
  "jian-yang": "Jian Yang",
};

/** Extra search phrases → core ids they should hit */
export const SEARCH_ALIASES: Record<string, string[]> = {
  "dragon": ["tolydragon"],
  "toly-dragon": ["tolydragon"],
  "tolydragon": ["tolydragon"],
  "toly dragon": ["tolydragon"],
  "toly hands": ["tolycap"],
  "toly-cap": ["tolycap"],
  "tolycap": ["tolycap"],
  "toly cap": ["tolycap"],
  "ggg": ["good-guy-greg"],
  "good-guy-greg": ["good-guy-greg"],
  "good guy greg": ["good-guy-greg"],
  "james franco": ["first-time"],
  "first time?": ["first-time"],
  "first-time": ["first-time"],
  "first time": ["first-time"],
  "keanu reeves": ["sad-keanu"],
  "keanu": ["sad-keanu"],
  "sad keanu": ["sad-keanu"],
  "drew scanlon": ["white-guy-blinking"],
  "blink": ["white-guy-blinking"],
  "white guy blinking": ["white-guy-blinking"],
  "blinking guy": ["white-guy-blinking"],
  "jordan": ["crying-jordan"],
  "michael jordan": ["crying-jordan"],
  "crying jordan": ["crying-jordan"],
  "rdj": ["rdj-face-you-make"],
  "tony stark": ["rdj-face-you-make"],
  "face you make (robert downey jr)": ["rdj-face-you-make"],
  "robert downey jr": ["rdj-face-you-make"],
  "lawyer": ["saul-goodman"],
  "saul goodman": ["saul-goodman"],
  "better call saul": ["saul-goodman"],
  "gordon ramsay": ["disgusted-gordon-ramsay"],
  "disgusted gordon ramsay": ["disgusted-gordon-ramsay"],
  "ramsay": ["disgusted-gordon-ramsay"],
  "chef": ["disgusted-gordon-ramsay"],
  "walter white": ["walter-white"],
  "heisenberg": ["walter-white"],
  "breaking bad": ["walter-white"],
  "the rock": ["the-rock-eyebrow"],
  "the rock eyebrow": ["the-rock-eyebrow"],
  "eyebrow": ["the-rock-eyebrow"],
  "dwayne johnson": ["the-rock-eyebrow"],
  "captain picard": ["annoyed-picard"],
  "picard": ["annoyed-picard"],
  "star trek": ["annoyed-picard"],
  "annoyed picard": ["annoyed-picard"],
  "rowan atkinson": ["mr-bean"],
  "mister bean": ["mr-bean"],
  "mr bean": ["mr-bean"],
  "shocked": ["steve-harvey-shocked"],
  "steve harvey": ["steve-harvey-shocked"],
  "steve harvey shocked": ["steve-harvey-shocked"],
  "family feud": ["steve-harvey-shocked"],
  "jackie chan confused": ["jackie-chan-confused"],
  "jackie chan": ["jackie-chan-confused"],
  "confused": ["jackie-chan-confused"],
  "wtf": ["jackie-chan-confused"],
  "you dont say": ["you-dont-say"],
  "nicolas cage": ["you-dont-say"],
  "you don't say": ["you-dont-say"],
  "cage": ["you-dont-say"],
  "laughing": ["el-risitas"],
  "spanish laughing guy": ["el-risitas"],
  "el risitas": ["el-risitas"],
  "risitas": ["el-risitas"],
  "gigachad": ["giga-chad"],
  "chad": ["giga-chad"],
  "giga chad": ["giga-chad"],
  "sigma": ["giga-chad"],
  "sponge cake": ["sponge-cake"],
  "shopkeeper": ["shopkeeper"],
  "doofy": ["doofy"],
  "shrug": ["shrug"],
  "pump it": [
    "pump-it",
    "drake-hotline",
    "they-dont-know",
    "expanding-brain",
    "trade-offer",
    "oprah-you-get-a",
    "absolute-cinema",
    "change-my-mind",
    "all-my-homies",
  ],
  pump: [
    "pump-it",
    "drake-hotline",
    "they-dont-know",
    "expanding-brain",
    "trade-offer",
    "oprah-you-get-a",
    "absolute-cinema",
  ],
  moon: ["drake-hotline", "expanding-brain", "they-dont-know"],
  "number go up": ["drake-hotline", "expanding-brain", "trade-offer"],
  harold: ["hide-pain-harold"],
  "hide the pain": ["hide-pain-harold"],
  "hide yo kids": ["hide-yo-kids"],
  "hide yo wife": ["hide-yo-kids"],
  "bed intruder": ["hide-yo-kids"],
  "steve jobs": ["steve-jobs"],
  turtleneck: ["steve-jobs"],
  skivvy: ["steve-jobs"],
  "same picture": ["theyre-same"],
  "they are the same": ["theyre-same"],
  "yall got any": ["yall-got-any", "yall-got-any-more"],
  "y u no": ["y-u-no"],
  "two buttons": ["two-buttons"],
  drake: ["drake-hotline"],
  "hotline bling": ["drake-hotline"],
  "distracted boyfriend": ["distracted-boyfriend"],
  "this is fine": ["this-is-fine"],
  "change my mind": ["change-my-mind"],
  "ancient aliens": ["ancient-aliens"],
  "always has been": ["always-has-been"],
  "one does not simply": ["one-does-not-simply"],
  "woman yelling": ["woman-yelling-cat"],
  "is this a pigeon": ["is-this-a-pigeon"],
  "cmon do something": ["cmon-do-something"],
  "come on do something": ["cmon-do-something"],
  unbothered: ["unbothered"],
  moisturized: ["unbothered"],
  flourishing: ["unbothered"],
};

const STOP = new Set(["a", "an", "the", "of", "and", "or", "to", "for"]);

export function splitMemeId(id: string): { face: string | null; core: string } {
  const lower = (id || "").toLowerCase();
  for (const f of FACE_PREFIXES) {
    const p = f + "-";
    if (lower.startsWith(p)) return { face: f, core: lower.slice(p.length) };
  }
  return { face: null, core: lower };
}

function titleCaseCore(core: string): string {
  return core
    .split("-")
    .filter(Boolean)
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export function prettyMemeName(id: string, fallback?: string): string {
  const { face, core } = splitMemeId(id);
  if (core.startsWith("metasal-imgflip-blank-")) {
    const short = core.replace("metasal-imgflip-blank-", "blank ");
    const title = titleCaseCore(short);
    if (!face) return title;
    return `${FACE_LABEL[face] || face} · ${title}`;
  }
  const title = CORE_TITLES[core] || fallback || titleCaseCore(core);
  if (!face) return title;
  const fl = FACE_LABEL[face] || face.charAt(0).toUpperCase() + face.slice(1);
  // avoid "Toly · Toly Screaming"
  const clean = title.replace(new RegExp(`^${fl}\\s+`, "i"), "");
  return `${fl} · ${clean}`;
}

function norm(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/-/g, " ")
    .replace(/[^\w\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function aliasesForCore(core: string): string[] {
  const extra: string[] = [];
  for (const [phrase, cores] of Object.entries(SEARCH_ALIASES)) {
    if (cores.includes(core)) extra.push(phrase);
  }
  extra.push(CORE_TITLES[core] || "");
  return extra.filter(Boolean);
}

export function memeSearchHay(t: {
  id: string;
  name?: string;
  tag?: string;
  keywords?: string[];
}): string {
  const { core } = splitMemeId(t.id);
  return norm(
    [
      t.id,
      t.name || "",
      prettyMemeName(t.id, t.name),
      t.tag || "",
      ...(t.keywords || []),
      ...aliasesForCore(core),
      core,
    ].join(" "),
  );
}

export function matchesMemeSearch(
  t: { id: string; name?: string; tag?: string; keywords?: string[] },
  q: string,
): boolean {
  const nq = norm(q);
  if (!nq) return true;
  const hay = memeSearchHay(t);
  if (hay.includes(nq)) return true;
  const toks = nq.split(" ").filter((w) => w.length > 1 && !STOP.has(w));
  if (!toks.length) return hay.includes(nq);
  return toks.every((tok) => hay.includes(tok));
}
