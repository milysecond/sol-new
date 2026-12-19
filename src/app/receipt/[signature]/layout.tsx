import type { Metadata } from "next";
import {
  formatReceiptAmount,
  formatUSD,
  isValidSignature,
  shortAddr,
  shortSig,
} from "@/lib/receipt";
import { loadReceipt } from "@/lib/receipt-server";

const BASE = "https://sol.new";

/** Page-specific Open Graph + Twitter card metadata for a single receipt. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ signature: string }>;
}): Promise<Metadata> {
  const { signature } = await params;
  const url = `${BASE}/receipt/${encodeURIComponent(signature)}`;

  let title = `Solana transaction receipt — sol.new`;
  let description =
    "A verified, shareable Solana transaction receipt on sol.new: amount, from, to, fee, and on-chain memo.";

  if (isValidSignature(signature)) {
    try {
      const result = await loadReceipt(signature);
      if (result.ok) {
        const tx = result.data;
        const symbol = tx.tokenSymbol || "SOL";
        const hasAmount = tx.type !== "unknown" && tx.amount > 0;
        const amount = hasAmount ? `${formatReceiptAmount(tx)} ${symbol}` : null;
        const usd = hasAmount && tx.usdValue != null && tx.usdValue > 0 ? ` (≈${formatUSD(tx.usdValue)})` : "";
        const failed = tx.status === "failed";

        title = amount
          ? `${failed ? "Failed: " : ""}${amount}${usd} receipt — sol.new`
          : `Transaction ${shortSig(signature)} receipt — sol.new`;

        const parts: string[] = [];
        if (amount && tx.to) {
          parts.push(`${failed ? "Failed transfer of" : "Sent"} ${amount} from ${shortAddr(tx.from, 4)} to ${shortAddr(tx.to, 4)}.`);
        } else {
          parts.push(`Transaction ${shortSig(signature)} on Solana.`);
        }
        if (tx.memo) parts.push(`Memo: “${tx.memo.replace(/\s+/g, " ").slice(0, 120)}”`);
        parts.push(failed ? "Status: failed on-chain." : "Verified on-chain · sol.new receipt.");
        description = parts.join(" ");
      }
    } catch {
      // Fall back to generic receipt metadata.
    }
  }

  const image = {
    url: `${url}/opengraph-image`,
    width: 1200,
    height: 630,
    alt: title,
  };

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
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      creator: "@soldotnew",
      images: [image],
    },
  };
}

export default function ReceiptSignatureLayout({ children }: { children: React.ReactNode }) {
  return children;
}
