import { featureOgImage, ogSize, ogContentType } from "@/lib/og";

export const alt = "How a liquidity pool sets a price — sol.new";
export const size = ogSize;
export const contentType = ogContentType;
export const runtime = "nodejs";

export default async function Image() {
  return featureOgImage({
    eyebrow: "Playground",
    title: "x × y = k",
    subtitle: "Fill a pool, buy tokens, and watch the price move. Pretend money.",
    cta: "Open the pool jar",
    accent: "purple",
    path: "sol.new/amm-demo",
  });
}
