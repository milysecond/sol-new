import { ImageResponse } from "next/og";
import { fetchLogo, ogContentType, ogSize } from "@/lib/og";

export const alt = "sol.new on WhatsApp — Wallet, Gifts & Token Launches in Chat";
export const size = ogSize;
export const contentType = ogContentType;
export const runtime = "nodejs";

const FONT_CDN = "https://cdn.jsdelivr.net/npm";

async function font(file: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(`${FONT_CDN}/@fontsource/inter@5.0.16/files/${file}`, {
      cache: "force-cache",
    });
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

const PILLS = [
  {
    label: "Wallet & Send",
    color: "#c4b5fd",
    bg: "rgba(124,58,237,0.20)",
    border: "rgba(139,92,246,0.55)",
  },
  {
    label: "Gifts & Claims",
    color: "#86efac",
    bg: "rgba(37,211,102,0.16)",
    border: "rgba(37,211,102,0.52)",
  },
  {
    label: "0 SOL Launches",
    color: "#e9d5ff",
    bg: "rgba(168,85,247,0.18)",
    border: "rgba(192,132,252,0.52)",
  },
];

export default async function Image() {
  const [logo, reg, bold, extra] = await Promise.all([
    fetchLogo(),
    font("inter-latin-400-normal.woff"),
    font("inter-latin-700-normal.woff"),
    font("inter-latin-800-normal.woff"),
  ]);

  const fonts = [
    reg && { name: "Inter", data: reg, weight: 400 as const, style: "normal" as const },
    bold && { name: "Inter", data: bold, weight: 700 as const, style: "normal" as const },
    extra && { name: "Inter", data: extra, weight: 800 as const, style: "normal" as const },
  ].filter(Boolean) as Array<{ name: string; data: ArrayBuffer; weight: 400 | 700 | 800; style: "normal" }>;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "#07060b",
          color: "white",
          fontFamily: "Inter, system-ui, sans-serif",
          position: "relative",
          overflow: "hidden",
        }}
      >
        {/* Glossy violet top-right glow */}
        <div
          style={{
            position: "absolute",
            display: "flex",
            top: -190,
            right: -130,
            width: 680,
            height: 680,
            borderRadius: 999,
            background: "radial-gradient(circle, rgba(124,58,237,0.44) 0%, transparent 68%)",
          }}
        />
        {/* WhatsApp green bottom-left ambient glow */}
        <div
          style={{
            position: "absolute",
            display: "flex",
            bottom: -260,
            left: 220,
            width: 620,
            height: 620,
            borderRadius: 999,
            background: "radial-gradient(circle, rgba(37,211,102,0.22) 0%, transparent 68%)",
          }}
        />
        {/* Left brand stripe */}
        <div
          style={{
            position: "absolute",
            display: "flex",
            left: 0,
            top: 0,
            bottom: 0,
            width: 10,
            background: "linear-gradient(180deg, #7c3aed 0%, #8b5cf6 52%, #25D366 100%)",
          }}
        />

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            padding: "56px 72px 56px 84px",
            position: "relative",
          }}
        >
          {/* Header */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {logo ? (
                <img src={logo} alt="" width={56} height={56} style={{ borderRadius: 15 }} />
              ) : (
                <div style={{ display: "flex", width: 56, height: 56, borderRadius: 15, background: "#7c3aed" }} />
              )}
              <div style={{ display: "flex", fontSize: 38, fontWeight: 800, letterSpacing: "-0.04em" }}>
                <span>sol</span>
                <span style={{ color: "#a78bfa" }}>.new</span>
              </div>
            </div>
            <div style={{ display: "flex", fontSize: 26, fontWeight: 600, color: "rgba(255,255,255,0.55)" }}>
              sol.new/whatsapp
            </div>
          </div>

          {/* Main content */}
          <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", paddingTop: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 22 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 20px",
                  borderRadius: 999,
                  background: "rgba(37,211,102,0.16)",
                  border: "1px solid rgba(37,211,102,0.55)",
                  fontSize: 22,
                  fontWeight: 700,
                  color: "#86efac",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    width: 11,
                    height: 11,
                    borderRadius: 999,
                    background: "#25D366",
                  }}
                />
                <span>Official Meta WhatsApp Cloud API</span>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                fontSize: 68,
                fontWeight: 800,
                letterSpacing: "-0.035em",
                lineHeight: 1.06,
                marginBottom: 18,
              }}
            >
              sol.new on WhatsApp
            </div>

            <div
              style={{
                display: "flex",
                fontSize: 32,
                fontWeight: 400,
                color: "rgba(255,255,255,0.78)",
                lineHeight: 1.3,
                maxWidth: 940,
                marginBottom: 38,
              }}
            >
              Wallet, Gifts &amp; Token Launches in Chat
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {PILLS.map((p) => (
                <div
                  key={p.label}
                  style={{
                    display: "flex",
                    padding: "12px 24px",
                    borderRadius: 16,
                    background: p.bg,
                    border: `1px solid ${p.border}`,
                    color: p.color,
                    fontSize: 23,
                    fontWeight: 700,
                  }}
                >
                  {p.label}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: fonts.length > 0 ? fonts : undefined,
    },
  );
}
