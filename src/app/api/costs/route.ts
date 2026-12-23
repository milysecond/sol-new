import { NextResponse } from "next/server";
import { mainnetRpcCall } from "@/lib/rpc-server";
import { FAIR_LAUNCH_FEE_RECIPIENT, FAIR_LAUNCH_FEE_USD, fairLaunchFeeLamports } from "@/lib/fair-launch-fee";
import { CURVE_ANTI_SNIPER_DURATION_SEC, CURVE_ANTI_SNIPER_START_FEE_PCT, CURVE_GRADUATION_SOL, CURVE_LAUNCH_SOL, CURVE_MIGRATION_FEE_PCT, CURVE_SPONSOR_COST_SOL, CURVE_TRADING_FEE_PCT } from "@/lib/curve-launch";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const JUP = `https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`;

const LAMPORT = 1 / 1_000_000_000;

const ACTIONS = [
  { id: "token_launch",     label: "Token launch — Curve (Meteora DBC)", sol: CURVE_LAUNCH_SOL, note: `free — sol.new pays ≈ ${CURVE_SPONSOR_COST_SOL} SOL rent (pool, vaults, mint, metadata) + fees; ${CURVE_ANTI_SNIPER_START_FEE_PCT}%→${CURVE_TRADING_FEE_PCT}% anti-sniper fee over ${CURVE_ANTI_SNIPER_DURATION_SEC}s, then ${CURVE_TRADING_FEE_PCT}% trading fee (100% to sol.new), ${CURVE_GRADUATION_SOL} SOL graduation, ${CURVE_MIGRATION_FEE_PCT}% migration fee` },
  { id: "nft_standard",     label: "NFT — Standard",             sol: 0.02,    note: "rent ≈ 0.015 + platform 0.005" },
  { id: "nft_compressed",   label: "NFT — Compressed",           sol: 0.001,   note: "platform fee only; Helius covers mint" },
  { id: "multisig_create",  label: "Multisig create (Squads)",   sol: 0.012,   note: "rent ≈ 0.002 (Squads v4 creation fee 0) + platform 0.01" },
  { id: "fair_launch",      label: "Token launch — Fair",         sol: 0,       note: "$1 USD paid in SOL by the creator (live SOL/USD price, rounded up) to the sol.new Fair fee wallet; sol.new pays the ~0.03 SOL on-chain rent" },
  { id: "tx_fee",           label: "Solana base tx fee",         sol: 5000 * LAMPORT, note: "5000 lamports per signature" },
  { id: "metadata_upload",  label: "Metadata upload",            sol: 0,       note: "Turso — free, $0 onchain" },
  { id: "image_upload",     label: "Image upload",               sol: 0,       note: "Vercel Blob — free, $0 onchain" },
  { id: "wallet_bootstrap", label: "Wallet bootstrap",           sol: 0,       note: "passkey + DB only" },
];

/** Account sizes for a flat /create token: SPL mint, Metaplex metadata (max), owner ATA. */
const FLAT_SIZES = { mint: 82, metadata: 679, ata: 165 } as const;
/** Last-known mainnet rent (lamports) for those sizes, used if the RPC is unavailable. */
const FLAT_RENT_FALLBACK = { mint: 540_750, metadata: 2_078_025, ata: 754_475 } as const;

async function flatTokenRow() {
  let rent: Record<keyof typeof FLAT_SIZES, number> = { ...FLAT_RENT_FALLBACK };
  let live = false;
  try {
    const vals = await Promise.all(
      (Object.keys(FLAT_SIZES) as (keyof typeof FLAT_SIZES)[]).map((k) =>
        mainnetRpcCall<number>("getMinimumBalanceForRentExemption", [FLAT_SIZES[k]], { timeoutMs: 5_000 }),
      ),
    );
    if (vals.every((v) => typeof v === "number" && v > 0)) {
      rent = { mint: vals[0]!, metadata: vals[1]!, ata: vals[2]! };
      live = true;
    }
  } catch {}
  const lamports = rent.mint + rent.metadata + rent.ata + 2 * 5000;
  return {
    id: "flat_token_create",
    label: "Flat token create (/create)",
    sol: +(lamports * LAMPORT).toFixed(6),
    note: `rent for mint ${FLAT_SIZES.mint}B + metadata ${FLAT_SIZES.metadata}B + ATA ${FLAT_SIZES.ata}B + 2 signatures${live ? "" : " (cached rent)"} — sol.new pays it; the creator pays a $1 Flat launch fee in SOL (live price) in the same tx; LP is extra on /pool`,
  };
}

export async function GET() {
  let solUsd: number | null = null;
  let priceSource: string | null = null;
  try {
    const res = await fetch(JUP, { next: { revalidate: 30 } });
    if (res.ok) {
      const data = (await res.json()) as Record<string, { usdPrice?: number } | undefined>;
      const p = data?.[SOL_MINT]?.usdPrice;
      if (typeof p === "number") {
        solUsd = p;
        priceSource = "jupiter";
      }
    }
  } catch {}

  const flat = await flatTokenRow();
  const fairFeeLamports = fairLaunchFeeLamports(solUsd);
  const actions = [flat, ...ACTIONS].map((a) =>
    a.id === "fair_launch"
      ? { ...a, sol: fairFeeLamports / 1e9, lamports: fairFeeLamports, usd: FAIR_LAUNCH_FEE_USD, recipient: FAIR_LAUNCH_FEE_RECIPIENT }
      : { ...a, usd: solUsd != null ? +(a.sol * solUsd).toFixed(6) : null },
  );

  return NextResponse.json(
    { solUsd, priceSource, updatedAt: new Date().toISOString(), actions },
    { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } }
  );
}
