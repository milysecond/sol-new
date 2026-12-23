import { ImageResponse } from "next/og";
import { ogSize, ogContentType, fetchLogo } from "@/lib/og";

export const alt = "Make a meme on sol.new, then turn it into an NFT or token";
export const size = ogSize;
export const contentType = ogContentType;

function MemeCard({ top, bottom, rotate, left }: { top: string; bottom: string; rotate: number; left: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left,
        top: 120,
        width: 300,
        height: 380,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "22px 16px",
        borderRadius: 24,
        background: "linear-gradient(160deg, #2a1f4d 0%, #15102a 100%)",
        border: "2px solid rgba(167,139,250,0.55)",
        boxShadow: "0 30px 80px rgba(124,58,237,0.35)",
        transform: "rotate(" + rotate + "deg)",
        color: "white",
        fontSize: 40,
        fontWeight: 800,
        textAlign: "center",
      }}
    >
      <div style={{ display: "flex" }}>{top}</div>
      <div
        style={{
          display: "flex",
          width: 150,
          height: 150,
          borderRadius: 999,
          background: "radial-gradient(circle at 35% 30%, #c4b5fd, #7c3aed 70%)",
        }}
      />
      <div style={{ display: "flex" }}>{bottom}</div>
    </div>
  );
}

export default async function Image() {
  const logo = await fetchLogo().catch(() => null);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: "#07060b",
          color: "white",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            background:
              "radial-gradient(ellipse 60% 60% at 80% 20%, rgba(124,58,237,0.45) 0%, rgba(139,92,246,0.12) 45%, transparent 75%)",
          }}
        />
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 10, display: "flex", background: "#8b5cf6" }} />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            padding: "0 60px",
            width: 640,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 28 }}>
            {logo ? <img src={logo} width={48} height={48} alt="" /> : null}
            <div style={{ display: "flex", fontSize: 34, fontWeight: 700 }}>
              sol<span style={{ color: "#a78bfa" }}>.new</span>
              <span style={{ color: "rgba(255,255,255,0.5)", marginLeft: 12 }}>/memes</span>
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 22, letterSpacing: 4, color: "#a78bfa", fontWeight: 700, marginBottom: 14 }}>
            MEME MAKER
          </div>
          <div style={{ display: "flex", fontSize: 72, fontWeight: 800, lineHeight: 1.02, letterSpacing: -2 }}>
            Make a meme.
          </div>
          <div style={{ display: "flex", fontSize: 72, fontWeight: 800, lineHeight: 1.02, letterSpacing: -2, color: "#c4b5fd" }}>
            Mint it or launch it.
          </div>
          <div style={{ display: "flex", fontSize: 28, color: "rgba(255,255,255,0.7)", marginTop: 24, lineHeight: 1.3 }}>
            Thousands of blanks. Caption, download, then turn it into an NFT or a Solana token.
          </div>
          <div style={{ display: "flex", gap: 14, marginTop: 34 }}>
            <div style={{ display: "flex", padding: "12px 26px", borderRadius: 999, background: "#7c3aed", fontSize: 26, fontWeight: 700 }}>
              Make NFT
            </div>
            <div
              style={{
                display: "flex",
                padding: "12px 26px",
                borderRadius: 999,
                border: "2px solid rgba(167,139,250,0.7)",
                color: "#c4b5fd",
                fontSize: 26,
                fontWeight: 700,
              }}
            >
              Launch Token
            </div>
          </div>
        </div>
        <MemeCard top="WHEN THE MEME" bottom="HITS DIFFERENT" rotate={-7} left={680} />
        <MemeCard top="SER," bottom="WAGMI" rotate={6} left={880} />
      </div>
    ),
    { ...size },
  );
}
