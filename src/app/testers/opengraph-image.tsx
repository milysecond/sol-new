import { ImageResponse } from "next/og";
import { fetchLogo, ogContentType, ogSize } from "@/lib/og";

export const alt = "Test sol.new, get rewarded — sol.new testers";
export const size = ogSize;
export const contentType = ogContentType;
export const runtime = "nodejs";

const FONT_CDN = "https://cdn.jsdelivr.net/npm";

async function font(file: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(`${FONT_CDN}/@fontsource/inter@5.0.16/files/${file}`, { cache: "force-cache" });
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

const PILLS = [
  { label: "Passkey Wallet", color: "#c084fc", bg: "rgba(168,85,247,0.16)", border: "rgba(168,85,247,0.55)" },
  { label: "Record Feedback", color: "#5eead4", bg: "rgba(20,184,166,0.14)", border: "rgba(45,212,191,0.5)" },
  { label: "Get Rewarded", color: "#f0abfc", bg: "rgba(217,70,239,0.14)", border: "rgba(232,121,249,0.5)" },
];

/** /testers link-preview card: dark sol.new brand, purple + teal glow, three step pills. */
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
          background: "#050508",
          color: "white",
          fontFamily: "Inter, system-ui, sans-serif",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            display: "flex",
            top: -200,
            right: -140,
            width: 680,
            height: 680,
            borderRadius: 999,
            background: "radial-gradient(circle, rgba(168,85,247,0.42) 0%, transparent 68%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            display: "flex",
            bottom: -260,
            left: 260,
            width: 620,
            height: 620,
            borderRadius: 999,
            background: "radial-gradient(circle, rgba(20,241,149,0.18) 0%, transparent 68%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            display: "flex",
            left: 0,
            top: 0,
            bottom: 0,
            width: 10,
            background: "linear-gradient(180deg, #9945FF 0%, #14F195 100%)",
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
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {logo ? (
                <img src={logo} alt="" width={56} height={56} style={{ borderRadius: 15 }} />
              ) : (
                <div style={{ display: "flex", width: 56, height: 56, borderRadius: 15, background: "#a855f7" }} />
              )}
              <div style={{ display: "flex", fontSize: 38, fontWeight: 800, letterSpacing: "-0.04em" }}>
                <span>sol</span>
                <span style={{ color: "#c084fc" }}>.new</span>
              </div>
            </div>
            <div style={{ display: "flex", fontSize: 26, fontWeight: 600, color: "rgba(255,255,255,0.55)" }}>
              sol.new/testers
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", paddingTop: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 22 }}>
              <div
                style={{
                  display: "flex",
                  width: 40,
                  height: 4,
                  borderRadius: 2,
                  background: "linear-gradient(90deg, #9945FF 0%, #14F195 100%)",
                }}
              />
              <div
                style={{
                  display: "flex",
                  fontSize: 24,
                  fontWeight: 700,
                  letterSpacing: "0.16em",
                  color: "rgba(216,180,254,0.95)",
                }}
              >
                TESTERS
              </div>
            </div>
            <div
              style={{
                display: "flex",
                fontSize: 88,
                fontWeight: 800,
                lineHeight: 1.04,
                letterSpacing: "-0.04em",
              }}
            >
              Test sol.new,
            </div>
            <div
              style={{
                display: "flex",
                fontSize: 88,
                fontWeight: 800,
                lineHeight: 1.04,
                letterSpacing: "-0.04em",
                color: "#5eead4",
              }}
            >
              get rewarded
            </div>
            <div
              style={{
                display: "flex",
                fontSize: 30,
                fontWeight: 400,
                color: "rgba(255,255,255,0.66)",
                marginTop: 22,
              }}
            >
              Try the passkey wallet, share feedback and a short video.
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {PILLS.map((p, i) => (
              <div key={p.label} style={{ display: "flex", alignItems: "center", gap: 16 }}>
                {i > 0 && (
                  <div style={{ display: "flex", fontSize: 30, color: "rgba(255,255,255,0.35)", marginRight: 0 }}>·</div>
                )}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "14px 28px",
                    borderRadius: 999,
                    background: p.bg,
                    border: `2px solid ${p.border}`,
                    fontSize: 28,
                    fontWeight: 700,
                    color: p.color,
                    letterSpacing: "-0.01em",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 34,
                      height: 34,
                      borderRadius: 999,
                      background: p.color,
                      color: "#050508",
                      fontSize: 20,
                      fontWeight: 800,
                    }}
                  >
                    {String(i + 1)}
                  </div>
                  {p.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    { ...ogSize, ...(fonts.length ? { fonts } : {}) },
  );
}
