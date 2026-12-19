import { ImageResponse } from "next/og";
import { fetchLogo, ogSize, ogContentType } from "@/lib/og";
import {
  formatReceiptAmount,
  formatUSD,
  isValidSignature,
  shortAddr,
  shortSig,
} from "@/lib/receipt";
import { loadReceipt, type ReceiptLoadResult } from "@/lib/receipt-server";

export const alt = "Solana transaction receipt on sol.new";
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

function truncate(s: string, n: number) {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
}

/** Give long unbroken memo tokens (ids, base58) places to wrap. */
function breakable(s: string) {
  return s.replace(/[^\s]{14,}/g, (tok) => tok.replace(/(.{12})/g, "$1\u200b"));
}

function formatOgTime(ts: number) {
  if (!ts) return "";
  return (
    new Date(ts * 1000).toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }) + " UTC"
  );
}

async function loadWithTimeout(signature: string): Promise<ReceiptLoadResult | null> {
  if (!isValidSignature(signature)) return null;
  try {
    return await Promise.race([
      loadReceipt(signature),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
    ]);
  } catch {
    return null;
  }
}

/** 1200×630 on-brand receipt share card: logo, amount, status, from → to, memo. */
export default async function Image({
  params,
}: {
  params: Promise<{ signature: string }>;
}) {
  const { signature } = await params;
  const [logo, reg, bold, extra, result] = await Promise.all([
    fetchLogo(),
    font("inter-latin-400-normal.woff"),
    font("inter-latin-700-normal.woff"),
    font("inter-latin-800-normal.woff"),
    loadWithTimeout(signature),
  ]);
  const fonts = [
    reg && { name: "Inter", data: reg, weight: 400 as const, style: "normal" as const },
    bold && { name: "Inter", data: bold, weight: 700 as const, style: "normal" as const },
    extra && { name: "Inter", data: extra, weight: 800 as const, style: "normal" as const },
  ].filter(Boolean) as Array<{ name: string; data: ArrayBuffer; weight: 400 | 700 | 800; style: "normal" }>;

  const tx = result && result.ok ? result.data : null;
  const failed = tx?.status === "failed";
  const symbol = tx?.tokenSymbol || "SOL";
  const hasAmount = !!tx && tx.type !== "unknown" && tx.amount > 0;
  const amount = hasAmount && tx ? formatReceiptAmount(tx) : null;
  const usd = hasAmount && tx && tx.usdValue != null && tx.usdValue > 0 ? `~${formatUSD(tx.usdValue)}` : null;
  const memo = tx?.memo ? truncate(tx.memo, 70) : null;
  const statusLabel = !tx ? "Receipt" : failed ? "Failed" : tx.status === "finalized" ? "Verified · Finalized" : "Verified · Confirmed";

  const amountSize = amount ? (amount.length > 12 ? 72 : amount.length > 9 ? 84 : 96) : 64;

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
            top: -220,
            right: -160,
            width: 700,
            height: 700,
            borderRadius: 999,
            background: "radial-gradient(circle, rgba(168,85,247,0.42) 0%, transparent 68%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            display: "flex",
            bottom: -280,
            left: 220,
            width: 640,
            height: 640,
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
            background: failed
              ? "#f43f5e"
              : "linear-gradient(180deg, #9945FF 0%, #14F195 100%)",
          }}
        />

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            padding: "48px 64px 44px 76px",
            position: "relative",
          }}
        >
          {/* Header */}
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
              <div
                style={{
                  display: "flex",
                  marginLeft: 6,
                  padding: "6px 16px",
                  borderRadius: 999,
                  border: "1px solid rgba(255,255,255,0.18)",
                  fontSize: 20,
                  fontWeight: 700,
                  letterSpacing: "0.12em",
                  color: "rgba(255,255,255,0.65)",
                }}
              >
                RECEIPT
              </div>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 22px",
                borderRadius: 999,
                background: failed ? "rgba(244,63,94,0.14)" : "rgba(34,197,94,0.14)",
                border: `2px solid ${failed ? "rgba(244,63,94,0.5)" : "rgba(74,222,128,0.45)"}`,
                color: failed ? "#fda4af" : "#86efac",
                fontSize: 24,
                fontWeight: 700,
              }}
            >
              {statusLabel}
            </div>
          </div>

          {/* Body */}
          <div style={{ display: "flex", flex: 1, gap: 40, marginTop: 34 }}>
            {/* Left: amount */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                width: 560,
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: 24,
                  fontWeight: 600,
                  color: "rgba(255,255,255,0.55)",
                  letterSpacing: "0.02em",
                }}
              >
                {tx
                  ? failed
                    ? "Failed transaction"
                    : tx.type === "spl-transfer"
                      ? `${symbol} transfer`
                      : tx.type === "sol-transfer"
                        ? "SOL transfer"
                        : "Solana transaction"
                  : "Solana transaction"}
              </div>
              {amount ? (
                <div style={{ display: "flex", alignItems: "baseline", gap: 16, marginTop: 6 }}>
                  <div
                    style={{
                      display: "flex",
                      fontSize: amountSize,
                      fontWeight: 800,
                      letterSpacing: "-0.04em",
                      lineHeight: 1,
                      color: failed ? "rgba(255,255,255,0.55)" : "#ffffff",
                    }}
                  >
                    {amount}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      fontSize: Math.round(amountSize * 0.5),
                      fontWeight: 800,
                      color: "#c084fc",
                      letterSpacing: "-0.02em",
                    }}
                  >
                    {symbol}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    fontSize: 64,
                    fontWeight: 800,
                    letterSpacing: "-0.04em",
                    marginTop: 6,
                  }}
                >
                  Transaction receipt
                </div>
              )}
              {usd && (
                <div style={{ display: "flex", fontSize: 32, color: "rgba(255,255,255,0.62)", marginTop: 10 }}>
                  {usd}
                </div>
              )}
              {tx?.timestamp ? (
                <div style={{ display: "flex", fontSize: 22, color: "rgba(255,255,255,0.42)", marginTop: 14 }}>
                  {formatOgTime(tx.timestamp)}
                </div>
              ) : null}
            </div>

            {/* Right: parties + memo */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                flex: 1,
                minWidth: 0,
                maxWidth: 470,
                gap: 16,
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 24,
                  padding: "22px 26px",
                  gap: 14,
                }}
              >
                {tx ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <div style={{ display: "flex", fontSize: 22, color: "rgba(255,255,255,0.5)" }}>From</div>
                      <div style={{ display: "flex", fontSize: 28, fontWeight: 700 }}>{shortAddr(tx.from, 5)}</div>
                    </div>
                    {tx.to && (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", fontSize: 22, color: "rgba(255,255,255,0.5)" }}>To</div>
                        <div style={{ display: "flex", fontSize: 28, fontWeight: 700 }}>{shortAddr(tx.to, 5)}</div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", fontSize: 22, color: "rgba(255,255,255,0.5)" }}>Signature</div>
                    <div style={{ display: "flex", fontSize: 28, fontWeight: 700 }}>{shortSig(signature || "")}</div>
                  </div>
                )}
                {tx && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      borderTop: "1px solid rgba(255,255,255,0.1)",
                      paddingTop: 14,
                    }}
                  >
                    <div style={{ display: "flex", fontSize: 20, color: "rgba(255,255,255,0.45)" }}>Signature</div>
                    <div style={{ display: "flex", fontSize: 22, color: "rgba(255,255,255,0.75)" }}>
                      {shortSig(tx.signature, 6)}
                    </div>
                  </div>
                )}
              </div>

              {memo && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    background: "linear-gradient(135deg, rgba(168,85,247,0.20) 0%, rgba(20,241,149,0.08) 100%)",
                    border: "1px solid rgba(192,132,252,0.45)",
                    borderRadius: 24,
                    padding: "18px 26px",
                    gap: 6,
                    maxWidth: "100%",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: "0.12em",
                      color: "#d8b4fe",
                    }}
                  >
                    ON-CHAIN MEMO
                  </div>
                  <div
                    style={{
                      display: "flex",
                      fontSize: memo.length > 40 ? 24 : 30,
                      fontWeight: 700,
                      lineHeight: 1.25,
                      maxWidth: "100%",
                      wordBreak: "break-all",
                    }}
                  >
                    {breakable(memo)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 26,
              fontSize: 22,
              color: "rgba(255,255,255,0.5)",
            }}
          >
            <div style={{ display: "flex" }}>Verified on-chain · shareable receipt</div>
            <div style={{ display: "flex", fontWeight: 600 }}>sol.new/receipt</div>
          </div>
        </div>
      </div>
    ),
    { ...ogSize, ...(fonts.length ? { fonts } : {}) },
  );
}
