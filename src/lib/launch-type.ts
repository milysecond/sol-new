/**
 * Launch types shown on Telegram launch notifications ("Type: …").
 * Pure helpers — safe to unit test without network access.
 */
export const LAUNCH_TYPES = [
  "fair",
  "curve",
  "flat",
  "pump",
  "bags",
  "meteora",
  "genesis",
  "float",
] as const;

export type LaunchType = (typeof LAUNCH_TYPES)[number];

const LABELS: Record<LaunchType, string> = {
  fair: "Fair",
  curve: "Curve",
  flat: "Flat",
  pump: "Pump",
  bags: "Bags",
  meteora: "Meteora",
  genesis: "Genesis",
  float: "Float",
};

const EMOJI: Record<LaunchType, string> = {
  fair: "⚖️",
  curve: "📈",
  flat: "✨",
  pump: "🚀",
  bags: "💰",
  meteora: "☄️",
  genesis: "🌱",
  float: "🎈",
};

/** Allowlist an untrusted launchType from a request body. */
export function parseLaunchType(v: unknown): LaunchType | null {
  if (typeof v !== "string") return null;
  const k = v.trim().toLowerCase();
  return (LAUNCH_TYPES as readonly string[]).includes(k) ? (k as LaunchType) : null;
}

export function launchTypeLabel(t: LaunchType | null | undefined, quote?: string | null): string {
  if (!t) return "Unknown";
  const q = typeof quote === "string" ? quote.trim().toUpperCase() : "";
  if (t === "fair" && (q === "SOL" || q === "USDC")) return "Fair (" + q + ")";
  return LABELS[t];
}

export function launchTypeEmoji(t: LaunchType | null | undefined): string {
  return t ? EMOJI[t] : "🏷️";
}

/** Public sol.new page for a launched token, by launch type. */
export function launchPageUrl(t: LaunchType | null | undefined, mint: string, network?: string | null): string {
  const cluster = network === "devnet" ? "?cluster=devnet" : "";
  if (t === "fair") return "https://sol.new/fair/" + mint + cluster;
  if (t === "genesis") return "https://sol.new/genesis/" + mint;
  if (t === "pump" || t === "bags") return "https://sol.new/launch/" + mint;
  return "https://sol.new/token/" + mint;
}
