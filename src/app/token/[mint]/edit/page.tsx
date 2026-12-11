import { redirect } from "next/navigation";

// Legacy URL: the hosted-metadata editor now lives in the single metadata editor at /manage/[mint].
export default async function LegacyEditRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { mint } = await params;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(v) ? v : v === undefined ? [] : [v]) qs.append(k, item);
  }
  const q = qs.toString();
  redirect(`/manage/${encodeURIComponent(mint)}${q ? `?${q}` : ""}`);
}
