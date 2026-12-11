/**
 * Fair-raffle draw + payout with an atomic DB claim (audit P2-H1).
 *
 * Order matters: claim open → drawing in Turso FIRST, then compute the winner
 * and pay out. Only the caller whose UPDATE affected exactly one row may move
 * money, so concurrent draw/cancel/tick requests can never double-pay.
 *
 * - Nothing moved on-chain (not enough entries, entropy/RPC failure before the
 *   payout send) → claim released back to open.
 * - Payout sent but unconfirmed / failed → raffle stays drawn with
 *   payout_sig NULL for manual follow-up; never auto-retried.
 */
import {
  claimRaffleTransition,
  releaseRaffleClaim,
  getAllRaffleWallets,
  markRaffleDrawn,
  saveVrfDraw,
  type FairRaffleRow,
} from "@/lib/db";
import { hashEntries, indexFromSeed, makeDrawId, sha256Hex } from "@/lib/vrf";
import { feePayerConfigured, payoutPrizeFromEscrow } from "@/lib/raffle-escrow";

export class RaffleClaimError extends Error {
  constructor(message: string, readonly status: 409 | 400) {
    super(message);
    this.name = "RaffleClaimError";
  }
}

export type DrawEntropy = () => Promise<{ slot: number; blockhash: string }>;

export type DrawResult = {
  drawId: string;
  winner: string;
  winnerIndex: number;
  payoutSig: string | null;
  payoutPending: boolean;
  entryCount: number;
};

export type DrawDeps = {
  claim: typeof claimRaffleTransition;
  release: typeof releaseRaffleClaim;
  wallets: typeof getAllRaffleWallets;
  saveDraw: typeof saveVrfDraw;
  markDrawn: typeof markRaffleDrawn;
  payout: typeof payoutPrizeFromEscrow;
  payoutEnabled: () => boolean;
};

const defaultDeps: DrawDeps = {
  claim: claimRaffleTransition,
  release: releaseRaffleClaim,
  wallets: getAllRaffleWallets,
  saveDraw: saveVrfDraw,
  markDrawn: markRaffleDrawn,
  payout: payoutPrizeFromEscrow,
  payoutEnabled: feePayerConfigured,
};

export function raffleHasEscrowedPrize(r: FairRaffleRow): boolean {
  return Boolean(r.deposit_sig && r.prize_amount_raw && r.creator_wallet && r.creator_wallet !== "sol.new");
}

export async function drawAndPayout(
  raffle: FairRaffleRow,
  opts: { entropy: DrawEntropy; seedTag: string; deps?: Partial<DrawDeps> },
): Promise<DrawResult> {
  const d = { ...defaultDeps, ...opts.deps };

  // Cheap pre-check so a too-early draw doesn't flap the status.
  const pre = await d.wallets(raffle.id);
  if (pre.length < raffle.min_entries) {
    throw new RaffleClaimError(`Need at least ${raffle.min_entries} entries (have ${pre.length})`, 400);
  }

  if (!(await d.claim(raffle.id, "open", "drawing"))) {
    throw new RaffleClaimError("Raffle is already being drawn or is closed", 409);
  }

  let id: string;
  let wallets: string[];
  let winnerIndex: number;
  let winner: string;
  try {
    wallets = await d.wallets(raffle.id);
    if (wallets.length < raffle.min_entries) {
      throw new RaffleClaimError(`Need at least ${raffle.min_entries} entries (have ${wallets.length})`, 400);
    }
    id = makeDrawId();
    const entriesHash = await hashEntries(wallets);
    const { slot, blockhash } = await opts.entropy();
    const seed = await sha256Hex(`${entriesHash}|${slot}|${blockhash}|${raffle.id}|${opts.seedTag}`);
    winnerIndex = indexFromSeed(seed, wallets.length);
    winner = wallets[winnerIndex]!;
    const verificationHash = await sha256Hex(`${seed}|${winnerIndex}|${winner}|${entriesHash}`);
    await d.saveDraw({
      id,
      mode: "list",
      entries: wallets,
      entriesHash,
      entryCount: wallets.length,
      winnerIndex,
      winner,
      seed,
      verificationHash,
      provider: "solana",
      slot,
      blockhash,
      title: raffle.title,
      wallet: raffle.creator_wallet,
    });
  } catch (e) {
    // Nothing on-chain yet — safe to reopen.
    await d.release(raffle.id, "drawing", "open").catch(() => {});
    throw e;
  }

  let payoutSig: string | null = null;
  let payoutPending = false;
  if (raffleHasEscrowedPrize(raffle) && d.payoutEnabled()) {
    try {
      const pay = await d.payout({
        winner,
        mint: raffle.prize_mint,
        amountRaw: BigInt(raffle.prize_amount_raw!),
        decimals: raffle.prize_decimals,
        programId: raffle.prize_program_id || undefined,
      });
      payoutSig = pay.signature;
    } catch (e) {
      // Status stays past `open` either way → no concurrent or automatic re-pay.
      payoutPending = true;
      console.error("[raffle payout] needs manual follow-up", raffle.id, e instanceof Error ? e.name : "error");
    }
  }

  await d.markDrawn({ raffleId: raffle.id, winnerWallet: winner, drawId: id, payoutSig });
  return { drawId: id, winner, winnerIndex, payoutSig, payoutPending, entryCount: wallets.length };
}
