import { featureOgImage, ogSize, ogContentType } from "@/lib/og";
import { getXGiftById } from "@/lib/x-gifts-db";
import { formatXGiftAmount, xGiftTokenLabel } from "@/lib/x-gifts";

export const alt = "Claim your X gift on sol.new";
export const size = ogSize;
export const contentType = ogContentType;

export default async function Image({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cleanId = (id || "").trim();

  try {
    const gift = cleanId ? await getXGiftById(cleanId) : null;
    if (gift) {
      const isNft = Boolean(gift.mint && gift.decimals === 0 && gift.amountBase === "1");
      const amt = formatXGiftAmount(gift.amountBase, gift.decimals);
      const label = xGiftTokenLabel(gift.token, gift.mint);
      const statusNote =
        gift.status === "claimed"
          ? "Already claimed on sol.new."
          : gift.status === "refunded"
            ? "Expired and refunded to sender."
            : "Sign in with X to claim in one tap with Face ID or any Solana wallet.";

      return featureOgImage({
        eyebrow: isNft ? "X NFT Gift" : "X Gift",
        title: isNft
          ? `NFT Gift (${label}) for @${gift.recipientHandle}`
          : `${amt} ${label} for @${gift.recipientHandle}`,
        subtitle: statusNote,
        cta: gift.status === "funded" ? "Claim with X" : "View gift",
        accent: "pink",
        path: `sol.new/gift/x/${cleanId.slice(0, 12)}`,
      });
    }
  } catch {
    /* fallback below */
  }

  return featureOgImage({
    eyebrow: "X Gift",
    title: "Solana gift for @X",
    subtitle: "Sign in with X to claim straight into a Face ID wallet or any Solana address.",
    cta: "Claim with X",
    accent: "pink",
    path: "sol.new/gift/x",
  });
}
