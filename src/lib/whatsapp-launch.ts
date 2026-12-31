/**
 * Server-side Meteora DBC Curve token launch for WhatsApp chat.
 *
 * Uses Solana Transaction v1 (SIMD-0385, 4,096-byte format) by default via
 * buildV1Transaction / simulateV1Transaction / sendAndConfirmV1Transaction.
 * sol.new's dev sponsor wallet pays rent + tx fees (0 SOL cost to the user).
 */
import { Connection, Keypair } from "@solana/web3.js";
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import {
  DEV_ALERT_LAMPORTS,
  DEV_MIN_LAMPORTS,
  devWalletConfigured,
  loadDevWallet,
} from "@/lib/create-token/dev-wallet";
import { IrysBalanceError, uploadToIrys } from "@/lib/create-token/irys";
import {
  DEFAULT_DECIMALS,
  DEFAULT_SUPPLY,
  buildMetadataJson,
  validateCreateInput,
} from "@/lib/create-token/token";
import { alertOncePerHour } from "@/lib/create-token/alerts";
import { DBC_PARTNER_CONFIG_MAINNET } from "@/lib/curve-launch";
import { CURVE_CU_LIMIT, CURVE_CU_PRICE_MICROLAMPORTS } from "@/lib/curve-launch-server";
import { WSOL_MINT_ADDRESS } from "@/lib/verify-tx";
import {
  buildV1Transaction,
  sendAndConfirmV1Transaction,
  simulateV1Transaction,
} from "@/lib/solana-v1-tx";
import { fetchWhatsAppMedia } from "@/lib/whatsapp-api";

export interface WhatsAppCurveLaunchInput {
  name: string;
  symbol: string;
  description?: string;
  mediaId?: string;
  creatorWallet?: string | null;
}

export type WhatsAppCurveLaunchResult =
  | {
      ok: true;
      mint: string;
      pool: string;
      signature: string;
      tokenUrl: string;
      meteoraUrl: string;
    }
  | {
      ok: false;
      error: string;
      fallbackUrl: string;
    };

const V1_CURVE_LOADED_ACCOUNTS_LIMIT = 16 * 1024 * 1024; // 16 MiB for DBC + Metaplex + Token programs
const V1_CURVE_PRIORITY_FEE_LAMPORTS = Math.max(
  5_000,
  Math.ceil((CURVE_CU_LIMIT * CURVE_CU_PRICE_MICROLAMPORTS) / 1_000_000),
);

export function buildPrefilledCurveUrl(input: {
  name: string;
  symbol: string;
  description?: string;
}): string {
  const params = new URLSearchParams({ mode: "curve", name: input.name, symbol: input.symbol });
  if (input.description?.trim()) params.set("description", input.description.trim());
  return `https://sol.new/create?${params.toString()}`;
}

function escapeXml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildDefaultTokenSvg(symbol: string): Uint8Array {
  const label = escapeXml(symbol.slice(0, 6).toUpperCase());
  const fontSize = label.length <= 3 ? 132 : label.length <= 5 ? 96 : 74;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="g" cx="30%" cy="25%" r="80%">
      <stop offset="0%" stop-color="#8b5cf6"/>
      <stop offset="55%" stop-color="#3b1d7a"/>
      <stop offset="100%" stop-color="#07060b"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="96" fill="url(#g)"/>
  <rect x="14" y="14" width="484" height="484" rx="84" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="6"/>
  <text x="256" y="286" text-anchor="middle" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-weight="800" font-size="${fontSize}" letter-spacing="-2">${label}</text>
  <text x="256" y="424" text-anchor="middle" fill="rgba(255,255,255,0.55)" font-family="system-ui,-apple-system,sans-serif" font-weight="600" font-size="28">sol.new</text>
</svg>`;
  return new TextEncoder().encode(svg);
}

/**
 * Execute a sponsored Meteora DBC Curve launch on mainnet using Solana v1 tx.
 */
export async function executeWhatsAppCurveLaunch(
  input: WhatsAppCurveLaunchInput,
): Promise<WhatsAppCurveLaunchResult> {
  // WhatsApp token launches are disabled: launches only from the sol.new web UI.
  // Read from the environment (not a literal) so the old code below stays type-checked.
  if (process.env.WHATSAPP_LAUNCHES_ENABLED !== "1") return {
    ok: false,
    error: "Token launches on WhatsApp are switched off.",
    fallbackUrl: "https://sol.new/curve",
  };
  const fallbackUrl = buildPrefilledCurveUrl(input);

  if (!devWalletConfigured()) {
    return {
      ok: false,
      error: "Sponsored launches are not configured yet — finish launching on sol.new:",
      fallbackUrl,
    };
  }

  const dev = loadDevWallet();
  const rpcUrl = mainnetRpcUrl();
  const conn = new Connection(rpcUrl, "confirmed");

  let devBalance = 0;
  try {
    devBalance = await conn.getBalance(dev.publicKey, "confirmed");
  } catch {
    return {
      ok: false,
      error: "Solana RPC is busy right now — try again or launch on sol.new:",
      fallbackUrl,
    };
  }

  if (devBalance < DEV_ALERT_LAMPORTS) {
    void alertOncePerHour("create_dev_low", "WhatsApp /curve dev wallet low", {
      wallet: dev.publicKey.toBase58(),
      sol: (devBalance / 1e9).toFixed(4),
    });
  }
  if (devBalance < DEV_MIN_LAMPORTS) {
    return {
      ok: false,
      error: "Free sponsored launches are paused while we top up — you can still launch on sol.new:",
      fallbackUrl,
    };
  }

  // 1. Upload token image (from WhatsApp media if attached, else clean default SVG) to Irys.
  let imageBytes: Uint8Array;
  let imageContentType = "image/svg+xml";
  if (input.mediaId) {
    const media = await fetchWhatsAppMedia(input.mediaId).catch(() => null);
    if (media) {
      imageBytes = media.bytes;
      imageContentType = media.contentType;
    } else {
      imageBytes = buildDefaultTokenSvg(input.symbol);
    }
  } else {
    imageBytes = buildDefaultTokenSvg(input.symbol);
  }

  let imageUrl: string;
  try {
    ({ url: imageUrl } = await uploadToIrys(imageBytes, imageContentType, dev.secretKey));
  } catch (e) {
    if (e instanceof IrysBalanceError) {
      void alertOncePerHour("create_irys_empty", "Irys balance empty — WhatsApp curve uploads failing", {
        wallet: dev.publicKey.toBase58(),
      });
    }
    return {
      ok: false,
      error: "Could not upload token artwork right now — try again or launch on sol.new:",
      fallbackUrl,
    };
  }

  const descBase = input.description?.trim() || `Launched on Solana via sol.new WhatsApp bot.`;
  const description = input.creatorWallet
    ? `${descBase} (Creator: ${input.creatorWallet})`.slice(0, 1000)
    : descBase;

  const validated = validateCreateInput({
    name: input.name,
    symbol: input.symbol,
    description,
    imageUrl,
    supply: DEFAULT_SUPPLY,
    decimals: DEFAULT_DECIMALS,
    website: "https://sol.new/whatsapp",
    twitter: "",
    telegram: "",
    discord: "",
  });
  if (!validated.ok) {
    return { ok: false, error: validated.error, fallbackUrl };
  }

  let metadataUri: string;
  try {
    const meta = buildMetadataJson(validated.value, imageContentType);
    ({ url: metadataUri } = await uploadToIrys(
      new TextEncoder().encode(JSON.stringify(meta)),
      "application/json",
      dev.secretKey,
    ));
  } catch {
    return {
      ok: false,
      error: "Metadata upload failed — try again or launch on sol.new:",
      fallbackUrl,
    };
  }

  // 2. Build Meteora DBC createPool instructions & wrap in Solana v1 transaction (SIMD-0385).
  const mint = Keypair.generate();
  const config = DBC_PARTNER_CONFIG_MAINNET;
  const pool = deriveDbcPoolAddress(WSOL_MINT_ADDRESS, mint.publicKey, config);

  try {
    const client = new DynamicBondingCurveClient(conn, "confirmed");
    const createTx = await client.pool.createPool({
      config,
      baseMint: mint.publicKey,
      name: validated.value.name,
      symbol: validated.value.symbol,
      uri: metadataUri,
      payer: dev.publicKey,
      poolCreator: dev.publicKey,
    });

    const buildForBlockhash = (recentBlockhash: string) =>
      buildV1Transaction({
        feePayer: dev.publicKey,
        recentBlockhash,
        instructions: createTx.instructions,
        config: {
          computeUnitLimit: CURVE_CU_LIMIT,
          priorityFeeLamports: V1_CURVE_PRIORITY_FEE_LAMPORTS,
          loadedAccountsDataSizeLimit: V1_CURVE_LOADED_ACCOUNTS_LIMIT,
        },
        signers: [
          { publicKey: dev.publicKey, secretKey: dev.secretKey },
          { publicKey: mint.publicKey, secretKey: mint.secretKey },
        ],
      });

    // Preflight simulate v1 transaction before broadcasting.
    const latestBh = await conn.getLatestBlockhash("confirmed");
    const simTx = buildForBlockhash(latestBh.blockhash);
    const sim = await simulateV1Transaction(rpcUrl, simTx, {
      sigVerify: true,
      replaceRecentBlockhash: false,
      commitment: "confirmed",
    });
    if (sim.err) {
      return {
        ok: false,
        error: "Launch simulation failed on-chain — try again or launch on sol.new:",
        fallbackUrl,
      };
    }

    const signature = await sendAndConfirmV1Transaction(rpcUrl, buildForBlockhash, {
      maxAttempts: 2,
      label: `WhatsApp curve launch ${validated.value.symbol}`,
    });

    const mintAddr = mint.publicKey.toBase58();
    const poolAddr = pool.toBase58();
    // Record server-side so the launch is announced (deduped by mint) even
    // though WhatsApp never calls POST /api/token.
    try {
      const { saveCurveLaunchRecord } = await import("@/lib/curve-launch-records");
      await saveCurveLaunchRecord({
        mint: mintAddr,
        wallet: input.creatorWallet || dev.publicKey.toBase58(),
        name: validated.value.name,
        symbol: validated.value.symbol,
        description: validated.value.description,
        imageUrl,
        metadataUri,
        signature,
        selfFunded: false,
        source: "whatsapp",
      });
      const { announceCurveMintIfLanded } = await import("@/lib/curve-launch-announce");
      await announceCurveMintIfLanded(mintAddr, "whatsapp");
    } catch (e) {
      console.error("[whatsapp-launch] record/announce failed", e instanceof Error ? e.message : "error");
    }
    return {
      ok: true,
      mint: mintAddr,
      pool: poolAddr,
      signature,
      tokenUrl: `https://sol.new/token/${mintAddr}`,
      meteoraUrl: `https://app.meteora.ag/dbc/${poolAddr}`,
    };
  } catch {
    return {
      ok: false,
      error: "Could not broadcast the curve launch right now — finish launching on sol.new:",
      fallbackUrl,
    };
  }
}
