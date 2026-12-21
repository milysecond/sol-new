import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  fetchImageBytes,
  imageFromMetadataUri,
  normalizeImageUrl,
  resolveLaunchImageCandidates,
  sniffImageType,
  tokenCardImageUrl,
  truncateCaption,
  TG_CAPTION_LIMIT,
} from "./telegram-photo";
import { notifyTokenLaunch, formatTokenLaunchCaption } from "./notify";

const MINT = "ETEdKU8y9vBG5h5U4Kn4f19Cs5DrFbybgJirJx94fomo";
const FAIR_MINT = "Gd44UgLHL8eFHNU6diMrnCnnP35epZ7iR9DasHR1yEXF";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
const HTML = new TextEncoder().encode("<!doctype html><html></html>");

type Call = { url: string; init?: RequestInit };

/** Install a fake fetch; routes map URL prefix → handler. Records calls. */
function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

const img = (b: Uint8Array, type = "application/octet-stream") =>
  new Response(b as BodyInit, { status: 200, headers: { "content-type": type } });
const tgOk = () => Response.json({ ok: true, result: {} });
const tgFail = (d: string) => Response.json({ ok: false, description: d }, { status: 400 });

test("normalizeImageUrl handles relative, ipfs, protocol-relative, http and rejects junk", () => {
  assert.equal(normalizeImageUrl("/images/abc.png"), "https://sol.new/images/abc.png");
  assert.equal(normalizeImageUrl("/og/page?path=%2Ffair"), "https://sol.new/og/page?path=%2Ffair");
  assert.equal(normalizeImageUrl("ipfs://QmABC/logo.png"), "https://nftstorage.link/ipfs/QmABC/logo.png");
  assert.equal(normalizeImageUrl("ipfs://ipfs/QmABC"), "https://nftstorage.link/ipfs/QmABC");
  assert.equal(normalizeImageUrl("//cdn.example.com/a.png"), "https://cdn.example.com/a.png");
  assert.equal(normalizeImageUrl("http://example.com/a.png"), "https://example.com/a.png");
  assert.equal(normalizeImageUrl(" https://gateway.irys.xyz/xyz "), "https://gateway.irys.xyz/xyz");
  assert.equal(normalizeImageUrl(""), null);
  assert.equal(normalizeImageUrl("   "), null);
  assert.equal(normalizeImageUrl(null), null);
  assert.equal(normalizeImageUrl("javascript:alert(1)"), null);
  assert.equal(normalizeImageUrl("ftp://example.com/a.png"), null);
  assert.equal(normalizeImageUrl("https://localhost/a.png"), null);
  assert.equal(normalizeImageUrl("https://127.0.0.1/a.png"), null);
  assert.equal(normalizeImageUrl("https://10.0.0.5/a.png"), null);
  assert.equal(normalizeImageUrl("https://192.168.1.1/a.png"), null);
  assert.equal(normalizeImageUrl("https://169.254.169.254/latest"), null);
  assert.ok(normalizeImageUrl("data:image/png;base64,iVBORw0KGgo=")?.startsWith("data:image/png"));
});

test("tokenCardImageUrl points at the per-token PNG card, site OG for bad mints", () => {
  assert.equal(tokenCardImageUrl(MINT), "https://sol.new/token/" + MINT + "/opengraph-image");
  assert.equal(tokenCardImageUrl(""), "https://sol.new/opengraph-image");
  assert.equal(tokenCardImageUrl("../etc"), "https://sol.new/opengraph-image");
});

test("sniffImageType recognises PNG/JPEG/GIF/WebP and rejects HTML", () => {
  assert.equal(sniffImageType(PNG)?.contentType, "image/png");
  assert.equal(sniffImageType(JPG)?.contentType, "image/jpeg");
  assert.equal(sniffImageType(WEBP)?.contentType, "image/webp");
  assert.equal(sniffImageType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))?.contentType, "image/gif");
  assert.equal(sniffImageType(HTML), null);
});

test("fetchImageBytes decodes data: URIs and rejects non-image responses", async () => {
  const dataUri = "data:image/png;base64," + Buffer.from(PNG).toString("base64");
  const d = await fetchImageBytes(dataUri);
  assert.equal(d?.contentType, "image/png");
  const m = mockFetch(() => new Response(HTML, { status: 200, headers: { "content-type": "image/png" } }));
  try {
    assert.equal(await fetchImageBytes("https://sol.new/nope"), null);
  } finally {
    m.restore();
  }
});

test("imageFromMetadataUri resolves image (and ipfs image) from metadata JSON", async () => {
  const m = mockFetch((url) => {
    if (url === "https://sol.new/metadata/aaaa.json") return Response.json({ name: "K", image: "" });
    if (url === "https://sol.new/metadata/bbbb.json") return Response.json({ image: "ipfs://QmLogo" });
    if (url === "https://sol.new/metadata/cccc.json") return Response.json({ image: "/images/c.webp" });
    return new Response("nope", { status: 404 });
  });
  try {
    assert.equal(await imageFromMetadataUri("https://sol.new/metadata/aaaa.json"), null);
    assert.equal(await imageFromMetadataUri("https://sol.new/metadata/bbbb.json"), "https://nftstorage.link/ipfs/QmLogo");
    assert.equal(await imageFromMetadataUri("https://sol.new/metadata/cccc.json"), "https://sol.new/images/c.webp");
    assert.equal(await imageFromMetadataUri("https://sol.new/metadata/dddd.json"), null);
  } finally {
    m.restore();
  }
});

test("resolveLaunchImageCandidates orders token image → metadata → card → site OG", async () => {
  const m = mockFetch(() => Response.json({ image: "https://cdn.example.com/meta.png" }));
  try {
    assert.deepEqual(
      await resolveLaunchImageCandidates({ imageUrl: "ipfs://QmX", metadataUri: "https://sol.new/metadata/x.json", mintAddress: MINT }),
      ["https://nftstorage.link/ipfs/QmX", "https://sol.new/token/" + MINT + "/opengraph-image", "https://sol.new/opengraph-image"],
    );
    assert.equal(m.calls.length, 0, "metadata not fetched when imageUrl is usable");
    assert.deepEqual(
      await resolveLaunchImageCandidates({ imageUrl: null, metadataUri: "https://sol.new/metadata/x.json", mintAddress: FAIR_MINT }),
      ["https://cdn.example.com/meta.png", "https://sol.new/token/" + FAIR_MINT + "/opengraph-image", "https://sol.new/opengraph-image"],
    );
    assert.deepEqual(
      await resolveLaunchImageCandidates({ imageUrl: "", mintAddress: FAIR_MINT }),
      ["https://sol.new/token/" + FAIR_MINT + "/opengraph-image", "https://sol.new/opengraph-image"],
    );
  } finally {
    m.restore();
  }
});

test("truncateCaption respects the 1,024 limit and keeps HTML balanced", () => {
  assert.equal(truncateCaption("short"), "short");
  const long = "<b>Title</b>\n\n" + "<i>" + "word ".repeat(400) + "</i>\n\n" + "Fish &amp; chips ".repeat(20) + '<a href="https://sol.new">x</a>';
  const out = truncateCaption(long);
  assert.ok(out.length <= TG_CAPTION_LIMIT, "len " + out.length);
  assert.ok(out.includes("…"));
  const opens = (out.match(/<i>/g) || []).length;
  const closes = (out.match(/<\/i>/g) || []).length;
  assert.equal(opens, closes, "tags balanced: " + out.slice(-40));
  assert.ok(!/&[a-z]*…/.test(out), "no split entity");
  assert.ok(!/<[^>]*…/.test(out), "no split tag");
  const emoji = "😀".repeat(1200);
  const e = truncateCaption(emoji);
  assert.ok(e.length <= TG_CAPTION_LIMIT);
  assert.ok(!/[\uD800-\uDBFF]…/.test(e), "no split surrogate");
});

// ---- notifyTokenLaunch end-to-end with mocked network ----

function tgCalls(calls: Call[]) {
  return calls.filter((c) => c.url.includes("api.telegram.org"));
}
function method(c: Call) {
  return c.url.split("/").pop();
}

test("Flat/Curve launch with https image → multipart sendPhoto upload, no sendMessage", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => {
    if (url === "https://gateway.irys.xyz/logo") return img(WEBP, "image/webp");
    if (url.includes("api.telegram.org")) return tgOk();
    return new Response("", { status: 200 });
  });
  try {
    await notifyTokenLaunch({ name: "Quarts", symbol: "QUARTS", imageUrl: "https://gateway.irys.xyz/logo", mintAddress: MINT, network: "mainnet", launchType: "curve" });
    const tg = tgCalls(m.calls);
    assert.equal(tg.length, 1);
    assert.equal(method(tg[0]), "sendPhoto");
    const body = tg[0].init?.body;
    assert.ok(body instanceof FormData, "multipart upload");
    const fd = body as FormData;
    assert.equal(fd.get("chat_id"), "@soldotnew");
    assert.equal(fd.get("parse_mode"), "HTML");
    const photo = fd.get("photo") as File;
    assert.ok(photo instanceof Blob);
    assert.equal(photo.type, "image/webp");
    assert.equal(photo.size, WEBP.byteLength);
    assert.ok(String(fd.get("caption")).includes("Type: Curve"));
    const kb = JSON.parse(String(fd.get("reply_markup")));
    assert.equal(kb.inline_keyboard[0][0].text, "View token");
  } finally {
    m.restore();
  }
});

test("Fair launch with no image (empty metadata image) → token card PNG uploaded", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const card = "https://sol.new/token/" + FAIR_MINT + "/opengraph-image";
  const m = mockFetch((url) => {
    if (url === "https://sol.new/metadata/f1bf54e4eaf318d0.json") return Response.json({ name: "Kiols", image: "" });
    if (url === card) return img(PNG, "image/png");
    if (url.includes("api.telegram.org")) return tgOk();
    return new Response("", { status: 404 });
  });
  try {
    await notifyTokenLaunch({
      name: "Kiols", symbol: "KIOS", imageUrl: null,
      metadataUri: "https://sol.new/metadata/f1bf54e4eaf318d0.json",
      mintAddress: FAIR_MINT, network: "mainnet", launchType: "fair", quoteSymbol: "SOL",
    });
    assert.ok(m.calls.some((c) => c.url === card), "card fetched");
    const tg = tgCalls(m.calls);
    assert.equal(tg.length, 1);
    assert.equal(method(tg[0]), "sendPhoto");
    const fd = tg[0].init?.body as FormData;
    assert.ok(fd instanceof FormData);
    assert.equal((fd.get("photo") as File).type, "image/png");
    assert.ok(String(fd.get("caption")).includes("Type: Fair (SOL)"));
    assert.equal(JSON.parse(String(fd.get("reply_markup"))).inline_keyboard[0][0].text, "View Fair launch");
  } finally {
    m.restore();
  }
});

test("Fair launch resolves image from metadataUri when imageUrl missing; relative image normalized", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => {
    if (url === "https://sol.new/metadata/e5e3.json") return Response.json({ image: "/images/6e9d.jpg" });
    if (url === "https://sol.new/images/6e9d.jpg") return img(JPG, "image/jpeg");
    if (url.includes("api.telegram.org")) return tgOk();
    return new Response("", { status: 404 });
  });
  try {
    await notifyTokenLaunch({ name: "Fair Coin", symbol: "FAIR", metadataUri: "https://sol.new/metadata/e5e3.json", mintAddress: FAIR_MINT, launchType: "fair", quoteSymbol: "USDC" });
    assert.ok(m.calls.some((c) => c.url === "https://sol.new/images/6e9d.jpg"));
    const tg = tgCalls(m.calls);
    assert.equal(method(tg[0]), "sendPhoto");
    assert.equal(((tg[0].init?.body as FormData).get("photo") as File).type, "image/jpeg");
  } finally {
    m.restore();
  }
});

test("relative imageUrl from /api/token is made absolute", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => {
    if (url === "https://sol.new/images/rel.png") return img(PNG);
    if (url.includes("api.telegram.org")) return tgOk();
    return new Response("", { status: 404 });
  });
  try {
    await notifyTokenLaunch({ name: "Flat", symbol: "FLAT", imageUrl: "/images/rel.png", mintAddress: MINT, launchType: "flat" });
    assert.ok(m.calls.some((c) => c.url === "https://sol.new/images/rel.png"));
    assert.equal(method(tgCalls(m.calls)[0]), "sendPhoto");
  } finally {
    m.restore();
  }
});

test("data: URI image is uploaded as multipart", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => (url.includes("api.telegram.org") ? tgOk() : new Response("", { status: 404 })));
  try {
    const uri = "data:image/png;base64," + Buffer.from(PNG).toString("base64");
    await notifyTokenLaunch({ name: "D", symbol: "D", imageUrl: uri, mintAddress: MINT, launchType: "flat" });
    const tg = tgCalls(m.calls);
    assert.equal(tg.length, 1);
    assert.ok(tg[0].init?.body instanceof FormData);
  } finally {
    m.restore();
  }
});

test("upload rejected → Telegram fetches URL; all image attempts fail → card fallback; then text-only", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  // Case 1: upload rejected but URL send accepted.
  let m = mockFetch((url, init) => {
    if (url === "https://cdn.example.com/a.png") return img(PNG);
    if (url.endsWith("/sendPhoto")) return init?.body instanceof FormData ? tgFail("PHOTO_INVALID_DIMENSIONS") : tgOk();
    if (url.includes("api.telegram.org")) return tgOk();
    return new Response("", { status: 404 });
  });
  try {
    await notifyTokenLaunch({ name: "A", symbol: "A", imageUrl: "https://cdn.example.com/a.png", mintAddress: MINT, launchType: "flat" });
    const tg = tgCalls(m.calls);
    assert.deepEqual(tg.map(method), ["sendPhoto", "sendPhoto"]);
    assert.ok(tg[0].init?.body instanceof FormData);
    assert.equal(typeof tg[1].init?.body, "string");
  } finally {
    m.restore();
  }

  // Case 2: token image fails both ways → falls back to card image.
  const card = "https://sol.new/token/" + MINT + "/opengraph-image";
  m = mockFetch((url, init) => {
    if (url === "https://cdn.example.com/bad.svg") return new Response("<svg/>", { status: 200 });
    if (url === "https://cdn.example.com/bad.svg" ) return tgOk();
    if (url === card) return img(PNG);
    if (url.endsWith("/sendPhoto")) {
      if (init?.body instanceof FormData) return tgOk();
      return tgFail("wrong type of the web page content");
    }
    return tgOk();
  });
  try {
    await notifyTokenLaunch({ name: "A", symbol: "A", imageUrl: "https://cdn.example.com/bad.svg", mintAddress: MINT, launchType: "genesis" });
    const tg = tgCalls(m.calls);
    assert.deepEqual(tg.map(method), ["sendPhoto", "sendPhoto"]);
    assert.equal(typeof tg[0].init?.body, "string", "svg can't be uploaded; URL attempt");
    assert.ok(tg[1].init?.body instanceof FormData, "card uploaded");
  } finally {
    m.restore();
  }

  // Case 3: everything fails → single text-only sendMessage.
  m = mockFetch((url) => {
    if (url.includes("api.telegram.org/bot") && url.includes("send")) return url.endsWith("sendMessage") && !url.includes("push") ? tgOk() : tgFail("failed");
    if (url.includes("api.telegram.org")) return tgFail("failed");
    if (url.includes("/api/push/send")) return new Response("", { status: 200 });
    return img(PNG);
  });
  try {
    await notifyTokenLaunch({ name: "A", symbol: "A", imageUrl: "https://cdn.example.com/a.png", mintAddress: MINT, launchType: "flat" });
    const tg = tgCalls(m.calls).filter((c) => c.url.includes("/bot"));
    const sends = tg.filter((c) => method(c) === "sendMessage");
    assert.equal(sends.length, 1);
    assert.equal(tg.filter((c) => method(c) === "sendPhoto").length, 6, "3 candidates × upload+URL");
    assert.equal(method(tg[tg.length - 1]), "sendMessage");
  } finally {
    m.restore();
  }
});

test("long description is trimmed so caption ≤ 1,024 and links survive", async () => {
  process.env.TG_BOT_TOKEN = "TESTTOKEN";
  const m = mockFetch((url) => (url.includes("api.telegram.org") ? tgOk() : img(PNG)));
  try {
    const description = ("Long <desc> & more " + "😀").repeat(80).slice(0, 500) + "x".repeat(600);
    await notifyTokenLaunch({ name: "Long", symbol: "LONG", description, imageUrl: "https://sol.new/images/a.png", mintAddress: MINT, launchType: "flat" });
    const fd = tgCalls(m.calls)[0].init?.body as FormData;
    const cap = String(fd.get("caption"));
    assert.ok(cap.length <= TG_CAPTION_LIMIT, "caption len " + cap.length);
    assert.ok(cap.includes("Buy on Jup"), "links kept");
    assert.ok(cap.includes(MINT), "mint kept");
    const full = formatTokenLaunchCaption({ name: "Long", symbol: "LONG", description, mintAddress: MINT, launchType: "flat" });
    assert.ok(full.length > TG_CAPTION_LIMIT, "precondition: full caption too long");
  } finally {
    m.restore();
  }
});

test("every launch route passes the image and metadata URI to the notifier", () => {
  const root = process.cwd();
  const token = readFileSync(path.join(root, "src/app/api/token/route.ts"), "utf8");
  const fair = readFileSync(path.join(root, "src/app/api/fair/launch/route.ts"), "utf8");
  const tokenCall = token.slice(token.indexOf("notifyTokenLaunch({"));
  assert.match(tokenCall.slice(0, 600), /imageUrl: data\.imageUrl/);
  assert.match(tokenCall.slice(0, 600), /metadataUri: data\.metadataUri/);
  const fairCall = fair.slice(fair.indexOf("notifyTokenLaunch({"));
  assert.match(fairCall.slice(0, 600), /imageUrl,/);
  assert.match(fairCall.slice(0, 600), /metadataUri: uri/);
  // Flat, Curve, Genesis, Pump, Bags, Meteora and Float all save through POST /api/token.
  for (const [file, type] of [
    ["src/app/create/flat-create.tsx", "flat"],
    ["src/app/curve/curve-launch.tsx", "curve"],
    ["src/app/token/page.tsx", "genesis"],
    ["src/app/float/page.tsx", "float"],
    ["src/app/launch/page.tsx", "pump"],
  ] as const) {
    const src = readFileSync(path.join(root, file), "utf8");
    assert.ok(src.includes('"/api/token"'), file + " posts to /api/token");
    assert.ok(src.includes('launchType: "' + type + '"'), file + " labels " + type);
  }
});
