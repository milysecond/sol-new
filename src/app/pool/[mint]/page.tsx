import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  redirect(`/pool?mint=${encodeURIComponent(mint)}`);
}
