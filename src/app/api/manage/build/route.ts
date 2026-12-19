/**
 * POST /api/manage/build — sponsored token management txs for /manage.
 *
 * Actions: update (metadata), mint (more supply), revokeMint, revokeFreeze,
 * lock (metadata). The dev wallet (MINT_DEV_KEYPAIR) is fee payer (and pays
 * a recipient ATA's rent when minting to a new holder). The server re-reads
 * the mint + metadata on-chain and refuses unless `owner` is the required
 * authority, builds every instruction itself, simulates, caps the dev spend,
 * partial-signs, and returns the tx for the user's wallet to sign. The user
 * can't alter it without invalidating the dev signature.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { sealCosignToken } from "@/lib/cosign-token";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { clientIpFrom, hitRateLimits, type RateRule } from "@/lib/rate-limit";
import { notifyEvent } from "@/lib/notify";
import { DEV_ALERT_LAMPORTS, devWalletConfigured, loadDevWallet } from "@/lib/create-token/dev-wallet";
import { IrysBalanceError, isIrysGatewayUrl, uploadToIrys } from "@/lib/create-token/irys";
import { alertOncePerHour } from "@/lib/create-token/alerts";
import { buildMetadataJson, metadataPda, validateCreateInput } from "@/lib/create-token/token";
import { NotAMintError, loadHolderBalance, loadOffchain, loadTokenState } from "@/lib/manage-token/chain";
import {
  MANAGE_ACTIONS,
  type ManageAction,
  buildBurnInstructions,
  buildMintMoreInstructions,
  buildRevokeInstructions,
  buildUpdateMetadataInstructions,
  canDo,
  capabilitiesFor,
  denyReason,
  formatRawAmount,
  mintHeadroom,
  nextDataV2,
  parseAddress,
  parseUiAmount,
  tokenProgramFor,
  validateBurn,
  validateNameSymbol,
} from "@/lib/manage-token/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Updates/revokes cost ~0.00001 SOL; a new recipient ATA ~0.00204 SOL. */
const MAX_DEV_SPEND_LAMPORTS = 5_000_000;
/** Refuse to build below this. */
const MANAGE_MIN_LAMPORTS = 6_000_000;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const MANAGE_LIMITS = {
  attemptIpHour: 60,
  walletHour: 10,
  walletDay: 25,
  ipHour: 20,
  globalDay: 100,
  ataWalletDay: 3,
  ataGlobalDay: 20,
} as const;

class UserFacing extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

async function limit(rules: RateRule[], msg: string): Promise<void> {
  let over: RateRule | null;
  try {
    over = await hitRateLimits(rules);
  } catch {
    throw new UserFacing("Token management is temporarily unavailable. Try again in a minute.", 503);
  }
  if (over) throw new UserFacing(msg, 429);
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export async function POST(req: NextRequest) {
  if (!devWalletConfigured()) return fail("Token management is not configured yet", 503);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("Invalid JSON");
  }
  if (!body || typeof body !== "object") return fail("Invalid JSON");

  const owner = parseAddress(body.owner, true);
  if (!owner) return fail("Connect a wallet first");
  const mint = parseAddress(body.mint);
  if (!mint) return fail("Invalid mint address");
  const action = String(body.action ?? "") as ManageAction;
  if (!MANAGE_ACTIONS.includes(action)) return fail("Unknown action");

  const ip = clientIpFrom(req.headers);
  const ownerStr = owner.toBase58();

  try {
    await limit([{ key: `manage:attempt:ip:${ip}`, limit: MANAGE_LIMITS.attemptIpHour, windowSec: 3600 }], "Too many requests — try again later");

    const dev = loadDevWallet();
    const conn = new Connection(mainnetRpcUrl(), "confirmed");

    let state;
    let devBalance: number;
    try {
      [state, devBalance] = await Promise.all([loadTokenState(conn, mint), conn.getBalance(dev.publicKey, "confirmed")]);
    } catch (e) {
      if (e instanceof NotAMintError) throw new UserFacing(e.message, 404);
      throw new UserFacing("Network busy — try again in a moment", 503);
    }

    // On-chain authority check BEFORE anything is spent or signed.
    // Burn is exempt: any holder may burn their own tokens, even if mint authority is revoked.
    if (action !== "burn") {
      const cap = capabilitiesFor(state, ownerStr);
      if (!canDo(cap, action)) throw new UserFacing(denyReason(state, action), 403);
    }
    const programId = tokenProgramFor(state.programId);
    if (!programId) throw new UserFacing("Unsupported token program");

    if (devBalance < DEV_ALERT_LAMPORTS) {
      void alertOncePerHour("create_dev_low", "/create dev wallet low", {
        wallet: dev.publicKey.toBase58(),
        sol: (devBalance / 1e9).toFixed(4),
      });
    }
    if (devBalance < MANAGE_MIN_LAMPORTS) throw new UserFacing("Free token management is paused while we top up. Try again soon.", 503);

    // Burn: prove the owner actually holds enough BEFORE touching the wallet /
    // global quotas, so naming someone else's address can't drain them (audit M-9).
    let burnPlan: { balance: Awaited<ReturnType<typeof loadHolderBalance>>; raw: bigint } | null = null;
    if (action === "burn") {
      const balance = await loadHolderBalance(conn, mint, owner, programId, state.decimals).catch(() => {
        throw new UserFacing("Network busy — try again in a moment", 503);
      });
      const b = validateBurn(String(body.amount ?? ""), state.decimals, balance);
      if (!b.ok) throw new UserFacing(b.error);
      burnPlan = { balance, raw: b.raw };
    } else if (action === "mint") {
      const raw = parseUiAmount(String(body.amount ?? ""), state.decimals);
      if (raw === null) throw new UserFacing(`Enter an amount above 0 with at most ${state.decimals} decimals`);
    }

    await limit(
      [
        { key: `manage:wallet:${ownerStr}`, limit: MANAGE_LIMITS.walletHour, windowSec: 3600 },
        { key: `manage:wallet:${ownerStr}`, limit: MANAGE_LIMITS.walletDay, windowSec: 86_400 },
        { key: `manage:ip:${ip}`, limit: MANAGE_LIMITS.ipHour, windowSec: 3600 },
        { key: "manage:global", limit: MANAGE_LIMITS.globalDay, windowSec: 86_400 },
      ],
      "You've made a lot of changes. Try again later.",
    );

    const fields: Record<string, string> = { action, mint: state.mint, owner: short(ownerStr) };
    let ixs;
    let metadataUri: string | undefined;

    if (action === "burn") {
      const { balance, raw: burnRaw } = burnPlan!;
      const b = { raw: burnRaw };
      ixs = buildBurnInstructions({
        owner,
        mint,
        ownerAta: new PublicKey(balance.account!),
        rawAmount: b.raw,
        decimals: state.decimals,
        programId,
      });
      fields.amount = formatRawAmount(b.raw, state.decimals);
    } else if (action === "mint") {
      const raw = parseUiAmount(String(body.amount ?? ""), state.decimals);
      if (raw === null) throw new UserFacing(`Enter an amount above 0 with at most ${state.decimals} decimals`);
      if (raw > mintHeadroom(BigInt(state.supply))) throw new UserFacing("That would push supply past the u64 maximum");
      // Off-curve recipients (Squads vaults, PDAs) may receive minted tokens.
      const recipient = body.recipient ? parseAddress(body.recipient) : owner;
      if (!recipient) throw new UserFacing("Recipient must be a valid Solana address");
      const ata = getAssociatedTokenAddressSync(mint, recipient, true, programId);
      const ataInfo = await conn.getAccountInfo(ata, "confirmed").catch(() => {
        throw new UserFacing("Network busy — try again in a moment", 503);
      });
      if (!ataInfo) {
        await limit(
          [
            { key: `manage:ata:wallet:${ownerStr}`, limit: MANAGE_LIMITS.ataWalletDay, windowSec: 86_400 },
            { key: "manage:ata:global", limit: MANAGE_LIMITS.ataGlobalDay, windowSec: 86_400 },
          ],
          "Daily limit for minting to new wallets reached. Mint to an existing holder or try tomorrow.",
        );
      }
      ixs = buildMintMoreInstructions({ payer: dev.publicKey, authority: owner, mint, recipient, rawAmount: raw, programId });
      fields.amount = formatRawAmount(raw, state.decimals);
      fields.recipient = short(recipient.toBase58());
    } else if (action === "revokeMint" || action === "revokeFreeze") {
      ixs = buildRevokeInstructions({ authority: owner, mint, kind: action === "revokeMint" ? "mint" : "freeze", programId });
    } else if (action === "lock") {
      ixs = buildUpdateMetadataInstructions({ metadata: metadataPda(mint), authority: owner, data: null, lock: true });
    } else {
      // update
      const md = state.metadata!;
      const ns = validateNameSymbol(body.name, body.symbol);
      if (!ns.ok) throw new UserFacing(ns.error);
      const imageUrl = String(body.imageUrl ?? "").trim();
      if (imageUrl && !isIrysGatewayUrl(imageUrl)) {
        // Only a fresh Irys upload or the token's current image is accepted.
        const current = md.uri ? await loadOffchain(md.uri) : null;
        if (!current || current.image !== imageUrl) throw new UserFacing("Upload a new logo or keep the current one");
      }
      const v = validateCreateInput({ ...body, name: ns.name, symbol: ns.symbol, imageUrl, supply: "1", decimals: 0 });
      if (!v.ok) throw new UserFacing(v.error);
      const imageType = IMAGE_TYPES.has(String(body.imageContentType)) ? String(body.imageContentType) : "image/png";
      try {
        ({ url: metadataUri } = await uploadToIrys(
          new TextEncoder().encode(JSON.stringify(buildMetadataJson(v.value, imageType))),
          "application/json",
          dev.secretKey,
        ));
      } catch (e) {
        if (e instanceof IrysBalanceError) {
          void alertOncePerHour("create_irys_empty", "Irys balance empty — /create uploads failing", { wallet: dev.publicKey.toBase58() });
          throw new UserFacing("Token storage is being topped up. Try again shortly.", 503);
        }
        throw new UserFacing("Metadata upload failed. Try again.", 502);
      }
      ixs = buildUpdateMetadataInstructions({
        metadata: metadataPda(mint),
        authority: owner,
        data: nextDataV2(md, ns.name, ns.symbol, metadataUri),
        lock: false,
      });
      fields.name = ns.name;
      fields.symbol = ns.symbol;
    }

    const latest = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: dev.publicKey, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(...ixs);

    // Backstop: the tx must succeed and cost the dev wallet no more than expected.
    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), {
      sigVerify: false,
      replaceRecentBlockhash: false,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [dev.publicKey.toBase58()] },
    });
    if (sim.value.err) throw new UserFacing("Could not prepare this change. Refresh and try again.", 502);
    const post = sim.value.accounts?.[0]?.lamports;
    const spend = typeof post === "number" ? devBalance - post : Number.POSITIVE_INFINITY;
    if (!(spend <= MAX_DEV_SPEND_LAMPORTS)) throw new UserFacing("Could not prepare this change. Try again.", 502);

    const signFirst = Boolean(body.signFirst || body.walletKind === "external");
    let signature: string;
    let cosignToken: string | undefined;
    if (signFirst) {
      signature = bs58.encode(nacl.sign.detached(tx.serializeMessage(), dev.secretKey));
      cosignToken = await sealCosignToken({
        tx,
        userPubkey: owner.toBase58(),
        sponsorPubkey: dev.publicKey.toBase58(),
      });
    } else {
      tx.partialSign(dev);
      signature = bs58.encode(tx.signatures[0]!.signature!);
    }

    void notifyEvent(
      { kind: "manage_token_built", emoji: "🛠️", title: "Token manager: tx built", fields: { ...fields, devSpendSol: (spend / 1e9).toFixed(6) } },
      { req },
    );

    return NextResponse.json({
      ok: true,
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      ...(cosignToken ? { cosignToken } : {}),
      signature,
      metadataUri,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
      sponsoredLamports: spend,
    });
  } catch (e) {
    if (e instanceof UserFacing) return fail(e.message, e.status);
    return fail("Could not prepare this change. Try again.", 502);
  }
}
