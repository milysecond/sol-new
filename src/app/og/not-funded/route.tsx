import { featureOgImage } from "@/lib/og";

export const runtime = "nodejs";

/** Dedicated link-preview card for the 404 "Not Funded" page. */
export async function GET() {
  const res = await featureOgImage({
    eyebrow: "404",
    title: "404 Not Funded",
    subtitle: "This page is not funded. Shake the wallet if you like, then launch a token instead.",
    cta: "Launch a token",
    accent: "orange",
    path: "sol.new",
  });
  res.headers.set(
    "Cache-Control",
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
  );
  return res;
}
