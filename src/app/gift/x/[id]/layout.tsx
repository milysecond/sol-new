import type { Metadata } from "next";
import { getXGiftById } from "@/lib/x-gifts-db";
import { formatXGiftAmount, xGiftTokenLabel } from "@/lib/x-gifts";

// Audit H3: render per request so Next.js stamps the CSP nonce on its scripts.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const cleanId = (id || "").trim();
  const path = `/gift/x/${encodeURIComponent(cleanId)}`;
  const url = `https://sol.new${path}`;

  let title = "Claim your X gift — sol.new";
  let description =
    "Sign in with X to claim your Solana gift straight into a Face ID passkey wallet or any Solana address.";

  try {
    const gift = cleanId ? await getXGiftById(cleanId) : null;
    if (gift) {
      const amt = formatXGiftAmount(gift.amountBase, gift.decimals);
      const label = xGiftTokenLabel(gift.token, gift.mint);
      title = `${amt} ${label} gift for @${gift.recipientHandle} — sol.new`;
      description =
        gift.status === "claimed"
          ? `This ${amt} ${label} gift for @${gift.recipientHandle} has been claimed on sol.new.`
          : `@${gift.recipientHandle}, sign in with X to claim ${amt} ${label} on sol.new — no seed phrase required.`;
    }
  } catch {
    /* fallback to generic X gift metadata */
  }

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: "sol.new",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
