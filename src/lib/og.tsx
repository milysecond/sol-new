import { ImageResponse } from "next/og";


const FONT_CDN = "https://cdn.jsdelivr.net/npm";
const FONTS = {
  interRegular: `${FONT_CDN}/@fontsource/inter@5.0.16/files/inter-latin-400-normal.woff`,
  interBold: `${FONT_CDN}/@fontsource/inter@5.0.16/files/inter-latin-700-normal.woff`,
  interExtraBold: `${FONT_CDN}/@fontsource/inter@5.0.16/files/inter-latin-800-normal.woff`,
};

export const ogSize = { width: 1200, height: 630 };
export const ogContentType = "image/png";

export type OgAccent = "purple" | "orange" | "green" | "blue" | "pink" | "cyan";

const ACCENTS: Record<
  OgAccent,
  { solid: string; soft: string; glow: string; label: string }
> = {
  purple: {
    solid: "#a855f7",
    soft: "rgba(168,85,247,0.55)",
    glow: "rgba(168,85,247,0.4)",
    label: "rgba(216,180,254,0.95)",
  },
  orange: {
    solid: "#f97316",
    soft: "rgba(249,115,22,0.5)",
    glow: "rgba(249,115,22,0.35)",
    label: "rgba(253,186,116,0.95)",
  },
  green: {
    solid: "#22c55e",
    soft: "rgba(34,197,94,0.45)",
    glow: "rgba(34,197,94,0.32)",
    label: "rgba(134,239,172,0.95)",
  },
  blue: {
    solid: "#3b82f6",
    soft: "rgba(59,130,246,0.5)",
    glow: "rgba(59,130,246,0.35)",
    label: "rgba(147,197,253,0.95)",
  },
  pink: {
    solid: "#d946ef",
    soft: "rgba(217,70,239,0.5)",
    glow: "rgba(217,70,239,0.35)",
    label: "rgba(240,171,252,0.95)",
  },
  cyan: {
    solid: "#06b6d4",
    soft: "rgba(6,182,212,0.45)",
    glow: "rgba(6,182,212,0.32)",
    label: "rgba(103,232,249,0.95)",
  },
};

async function fetchFont(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url, { cache: "force-cache" });
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/**
 * sol.new logo as an embedded PNG data URI (public/icon-512.png).
 * Previously fetched `${API_BASE}/icon-512.png` at runtime, which fails when the
 * Worker calls its own hostname on Cloudflare, so OG cards fell back to a plain
 * purple square. Embedding removes the network dependency entirely.
 */
const LOGO_PNG_BASE64 =
  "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";

export async function fetchLogo(): Promise<string | null> {
  return `data:image/png;base64,${LOGO_PNG_BASE64}`;
}

async function loadFonts() {
  const [interReg, interBold, interExtra] = await Promise.all([
    fetchFont(FONTS.interRegular),
    fetchFont(FONTS.interBold),
    fetchFont(FONTS.interExtraBold),
  ]);
  return [
    interReg && { name: "Inter", data: interReg, weight: 400 as const, style: "normal" as const },
    interBold && { name: "Inter", data: interBold, weight: 700 as const, style: "normal" as const },
    interExtra && { name: "Inter", data: interExtra, weight: 800 as const, style: "normal" as const },
  ].filter(Boolean) as Array<{
    name: string;
    data: ArrayBuffer;
    weight: 400 | 700 | 800;
    style: "normal";
  }>;
}

/**
 * Premium dark 1200×630 feature card. Shared visual language for product OGs.
 * No emoji. Tight type. Accent bar + single glow.
 */
export async function featureOgImage(opts: {
  eyebrow: string;
  title: string;
  subtitle: string;
  cta?: string;
  accent?: OgAccent;
  /** Small path shown under brand, e.g. sol.new/token */
  path?: string;
}) {
  const accent = ACCENTS[opts.accent || "purple"];
  const [logo, fonts] = await Promise.all([fetchLogo(), loadFonts()]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "#050508",
          color: "white",
          fontFamily: "Inter, system-ui, sans-serif",
          position: "relative",
          overflow: "hidden",
        }}
      >
        {/* Ambient glows */}
        <div
          style={{
            position: "absolute",
            display: "flex",
            top: -180,
            right: -120,
            width: 640,
            height: 640,
            borderRadius: 999,
            background: `radial-gradient(circle, ${accent.glow} 0%, transparent 68%)`,
          }}
        />
        <div
          style={{
            position: "absolute",
            display: "flex",
            bottom: -220,
            left: -160,
            width: 560,
            height: 560,
            borderRadius: 999,
            background: "radial-gradient(circle, rgba(255,255,255,0.06) 0%, transparent 70%)",
          }}
        />

        {/* Left accent rail */}
        <div
          style={{
            position: "absolute",
            display: "flex",
            left: 0,
            top: 0,
            bottom: 0,
            width: 8,
            background: accent.solid,
          }}
        />

        {/* Content */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            padding: "56px 72px 48px 80px",
            position: "relative",
          }}
        >
          {/* Brand row */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logo}
                  alt=""
                  width={52}
                  height={52}
                  style={{ borderRadius: 14 }}
                />
              ) : (
                <div
                  style={{
                    display: "flex",
                    width: 52,
                    height: 52,
                    borderRadius: 14,
                    background: accent.solid,
                  }}
                />
              )}
              <div
                style={{
                  display: "flex",
                  fontSize: 34,
                  fontWeight: 800,
                  letterSpacing: "-0.04em",
                }}
              >
                <span>sol</span>
                <span style={{ color: accent.solid }}>.new</span>
              </div>
            </div>
            {opts.path && (
              <div
                style={{
                  display: "flex",
                  fontSize: 22,
                  fontWeight: 600,
                  color: "rgba(255,255,255,0.45)",
                  letterSpacing: "-0.01em",
                }}
              >
                {opts.path}
              </div>
            )}
          </div>

          {/* Body */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              justifyContent: "center",
              paddingTop: 24,
              paddingBottom: 16,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                marginBottom: 20,
              }}
            >
              <div
                style={{
                  display: "flex",
                  width: 36,
                  height: 3,
                  borderRadius: 2,
                  background: accent.solid,
                }}
              />
              <div
                style={{
                  display: "flex",
                  fontSize: 22,
                  fontWeight: 700,
                  letterSpacing: "0.14em",
                  textTransform: "uppercase",
                  color: accent.label,
                }}
              >
                {opts.eyebrow}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                fontSize: 72,
                fontWeight: 800,
                lineHeight: 1.05,
                letterSpacing: "-0.035em",
                maxWidth: 980,
              }}
            >
              {opts.title}
            </div>

            <div
              style={{
                display: "flex",
                fontSize: 28,
                fontWeight: 400,
                color: "rgba(255,255,255,0.62)",
                marginTop: 22,
                maxWidth: 860,
                lineHeight: 1.35,
              }}
            >
              {opts.subtitle}
            </div>
          </div>

          {/* Footer */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderTop: "1px solid rgba(255,255,255,0.1)",
              paddingTop: 28,
            }}
          >
            <div
              style={{
                display: "flex",
                fontSize: 20,
                fontWeight: 500,
                color: "rgba(255,255,255,0.45)",
              }}
            >
              Passkey-secured Solana tools
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                padding: "14px 30px",
                borderRadius: 999,
                background: accent.solid,
                fontSize: 22,
                fontWeight: 700,
                color: "white",
                letterSpacing: "-0.01em",
              }}
            >
              {opts.cta ?? "Open sol.new"}
            </div>
          </div>
        </div>
      </div>
    ),
    { ...ogSize, fonts },
  );
}

/** Default homepage / brand OG. */
export async function brandOgImage(opts?: { subtitle?: string }) {
  return featureOgImage({
    eyebrow: "sol.new",
    title: "Create on Solana",
    subtitle:
      opts?.subtitle ??
      "Tokens, NFTs, wallets, pay, gifts, and more. Face ID. No seed phrases.",
    cta: "Start free",
    accent: "purple",
    path: "sol.new",
  });
}
