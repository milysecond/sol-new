/**
 * GET /api/manage/token/:mint — on-chain SPL mint + Metaplex metadata +
 * off-chain JSON for the /manage editor. Read-only, no secrets returned.
 */
import { NextRequest, NextResponse } from "next/server";
import { Connection } from "@solana/web3.js";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { clientIpFrom, hitRateLimits } from "@/lib/rate-limit";
import { NotAMintError, loadHolderBalance, loadOffchain, loadTokenState } from "@/lib/manage-token/chain";
import { tokenProgramFor, type HolderBalance } from "@/lib/manage-token/token";
import { parseAddress } from "@/lib/manage-token/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ mint: string }> }) {
  const { mint: raw } = await params;
  const mint = parseAddress(raw);
  if (!mint) return NextResponse.json({ ok: false, error: "Invalid mint address" }, { status: 400 });

  try {
    const over = await hitRateLimits([{ key: `manage:read:ip:${clientIpFrom(req.headers)}`, limit: 240, windowSec: 3600 }]);
    if (over) return NextResponse.json({ ok: false, error: "Too many requests — try again later" }, { status: 429 });
  } catch {
    /* read-only: fail open */
  }

  try {
    const state = await loadTokenState(new Connection(mainnetRpcUrl(), "confirmed"), mint);
    const offchain = state.metadata?.uri ? await loadOffchain(state.metadata.uri) : null;
    let balance: HolderBalance | null = null;
    const owner = parseAddress(req.nextUrl.searchParams.get("owner"), true);
    const programId = tokenProgramFor(state.programId);
    if (owner && programId) {
      // Best effort: a balance read failure shouldn't hide the token itself.
      balance = await loadHolderBalance(new Connection(mainnetRpcUrl(), "confirmed"), mint, owner, programId, state.decimals).catch(() => null);
    }
    const md = state.metadata;
    return NextResponse.json(
      {
        ok: true,
        token: {
          mint: state.mint,
          programId: state.programId,
          decimals: state.decimals,
          supply: state.supply,
          mintAuthority: state.mintAuthority,
          freezeAuthority: state.freezeAuthority,
          metadata: md
            ? { name: md.name, symbol: md.symbol, uri: md.uri, updateAuthority: md.updateAuthority, isMutable: md.isMutable }
            : null,
        },
        offchain,
        balance,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (e instanceof NotAMintError) return NextResponse.json({ ok: false, error: e.message }, { status: 404 });
    return NextResponse.json({ ok: false, error: "Network busy — try again in a moment" }, { status: 503 });
  }
}
