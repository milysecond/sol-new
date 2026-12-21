/**
 * Server-only: discover DBC pools for sol.new configs, read the Squads multisig,
 * and build UNSIGNED Squads proposal transactions for claiming partner fees.
 * Never signs or sends.
 */
import {
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import * as multisig from "@sqds/multisig";
import BN from "bn.js";
import { mainnetRpcEndpoints } from "@/lib/rpc-server";
import {
  ATA_PROGRAM,
  CLAIM_CONFIGS,
  CLAIM_MULTISIG,
  CLAIM_VAULT,
  CLAIM_VAULT_INDEX,
  DBC_PROGRAM_ID,
  MAX_POOLS_PER_PROPOSAL,
  MAX_TX_BYTES,
  PERM_INITIATE,
  TOKEN_PROGRAM,
  WSOL_MINT,
  ClaimSelectionError,
  applyClaimSelection,
  chunk,
  filterOwnedPools,
  parseClaimSelection,
  hasPerm,
  isPendingStatus,
  parsePoolAccount,
  sortPools,
  totalClaimableLamports,
  type ClaimOverview,
  type ClaimPool,
  type ClaimProposal,
} from "@/lib/claim-fees";

const PUBLIC_MAINNET = "https://api.mainnet-beta.solana.com";

/**
 * Server RPC endpoints: api.mainnet-beta first (supports getProgramAccounts, which
 * pool discovery needs), then the app's configured server RPC (MAINNET_RPC) if set.
 * Endpoint URLs are never returned to clients or logged.
 */
export function claimRpcEndpoints(): string[] {
  // api.mainnet-beta first, then the app's existing server RPC pool (paid endpoints,
  // MAINNET_RPC override). Cloudflare egress gets 403 from api.mainnet-beta.
  let pool: string[] = [];
  try {
    pool = mainnetRpcEndpoints();
  } catch {
    pool = [];
  }
  const list = [process.env.CLAIM_RPC_URL?.trim() || "", PUBLIC_MAINNET, ...pool];
  return [...new Set(list.filter((u) => /^https:\/\//.test(u)))];
}

/** fetch that tries each endpoint in order on network errors, 403/408/429 and 5xx. */
const failoverFetch: typeof fetch = async (_input, init) => {
  const endpoints = claimRpcEndpoints();
  let last: Response | null = null;
  let lastErr: unknown = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        // JSON-RPC errors that mean "this endpoint can't serve it" -> try next
        const text = await res.text();
        if (/"error"/.test(text) && /(blocked|forbidden|unavailable|personal token|rate|limit)/i.test(text) && endpoints.length > 1) {
          last = new Response(text, { status: 200, headers: { "content-type": "application/json" } });
          continue;
        }
        return new Response(text, { status: res.status, headers: res.headers });
      }
      last = res;
      if (![401, 403, 408, 429].includes(res.status) && res.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (last) return last;
  throw new Error(lastErr ? "RPC request failed" : "No RPC endpoint configured");
};

export function claimConnection(): Connection {
  return new Connection(claimRpcEndpoints()[0] || PUBLIC_MAINNET, { commitment: "confirmed", fetch: failoverFetch });
}

async function tokenNames(mints: string[]): Promise<Map<string, { name: string; symbol: string; icon: string | null }>> {
  const out = new Map<string, { name: string; symbol: string; icon: string | null }>();
  if (mints.length === 0) return out;
  try {
    const res = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${mints.join(",")}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const arr = (await res.json()) as { id: string; name?: string; symbol?: string; icon?: string }[];
      for (const t of Array.isArray(arr) ? arr : []) {
        if (t?.id) out.set(t.id, { name: t.name || "", symbol: t.symbol || "", icon: t.icon || null });
      }
    }
  } catch {
    // names are optional
  }
  return out;
}

export async function discoverPools(conn: Connection): Promise<ClaimPool[]> {
  const client = new DynamicBondingCurveClient(conn, "confirmed");
  const configs: { key: string; feeClaimer: string }[] = [];
  const all: ClaimPool[] = [];
  for (const cfg of CLAIM_CONFIGS) {
    const key = new PublicKey(cfg.key);
    const pc = await client.state.getPoolConfig(key);
    if (!pc) continue;
    configs.push({ key: cfg.key, feeClaimer: pc.feeClaimer.toBase58() });
    const pools = await client.state.getPoolsByConfig(key);
    for (const p of pools) all.push(parsePoolAccount(p.publicKey, p.account, cfg.label));
  }
  const owned = sortPools(filterOwnedPools(all, configs));
  const names = await tokenNames([...new Set(owned.map((p) => p.baseMint))]);
  for (const p of owned) {
    const n = names.get(p.baseMint);
    if (n) {
      p.name = n.name;
      p.symbol = n.symbol;
      p.icon = n.icon;
    }
  }
  return owned;
}

type VaultMsg = {
  accountKeys: PublicKey[];
  instructions: { programIdIndex: number; accountIndexes: number[]; data: Uint8Array | Buffer | number[] }[];
  addressTableLookups?: unknown[];
};

/** Pools referenced by a claim vault tx: DBC claim accounts include the pool. */
function poolsInVaultTx(msg: VaultMsg, known: Set<string>): string[] {
  const found = new Set<string>();
  for (const k of msg.accountKeys) {
    const s = k.toBase58();
    if (known.has(s)) found.add(s);
  }
  return [...found];
}

export async function loadMultisig(conn: Connection, knownPools: Set<string>) {
  const msPda = new PublicKey(CLAIM_MULTISIG);
  const ms = await multisig.accounts.Multisig.fromAccountAddress(conn, msPda);
  const txIndex = Number(ms.transactionIndex.toString());
  const stale = Number(ms.staleTransactionIndex.toString());
  const members = ms.members.map((m) => ({
    key: m.key.toBase58(),
    mask: (m.permissions as unknown as { mask: number }).mask ?? 0,
  }));
  const start = Math.max(1, stale + 1, txIndex - 40);
  const idxs: number[] = [];
  for (let i = txIndex; i >= start; i--) idxs.push(i);
  const rows = await Promise.all(
    idxs.map(async (i): Promise<ClaimProposal | null> => {
      const idx = BigInt(i);
      const [pPda] = multisig.getProposalPda({ multisigPda: msPda, transactionIndex: idx });
      const pr = await multisig.accounts.Proposal.fromAccountAddress(conn, pPda).catch(() => null);
      if (!pr) return null;
      const status = (pr.status as unknown as { __kind: string }).__kind;
      const [tPda] = multisig.getTransactionPda({ multisigPda: msPda, index: idx });
      const vt = await multisig.accounts.VaultTransaction.fromAccountAddress(conn, tPda).catch(() => null);
      let kind: ClaimProposal["kind"] = "other";
      let isClaim = false;
      let instructionCount = 0;
      let pools: string[] = [];
      if (vt) {
        kind = "vault";
        const msg = vt.message as unknown as VaultMsg;
        instructionCount = msg.instructions.length;
        const progs = msg.instructions.map((ix) => msg.accountKeys[ix.programIdIndex]?.toBase58() || "");
        isClaim =
          progs.includes(DBC_PROGRAM_ID) &&
          progs.every((p) => p === DBC_PROGRAM_ID || p === TOKEN_PROGRAM || p === ATA_PROGRAM);
        pools = poolsInVaultTx(msg, knownPools);
      } else {
        const cfg = await multisig.accounts.ConfigTransaction.fromAccountAddress(conn, tPda).catch(() => null);
        if (cfg) kind = "config";
      }
      return {
        index: i,
        status,
        approved: pr.approved.map((k) => k.toBase58()),
        rejected: pr.rejected.map((k) => k.toBase58()),
        cancelled: pr.cancelled.map((k) => k.toBase58()),
        kind,
        isClaim,
        instructionCount,
        stale: i <= stale,
        pools,
      };
    }),
  );
  return {
    threshold: ms.threshold,
    transactionIndex: txIndex,
    staleTransactionIndex: stale,
    members,
    proposals: rows.filter((r): r is ClaimProposal => !!r && isPendingStatus(r.status)),
  };
}

export async function loadOverview(): Promise<ClaimOverview> {
  const conn = claimConnection();
  const pools = await discoverPools(conn);
  const [vaultLamports, ms] = await Promise.all([
    conn.getBalance(new PublicKey(CLAIM_VAULT)),
    loadMultisig(conn, new Set(pools.map((p) => p.pool))),
  ]);
  return {
    multisig: CLAIM_MULTISIG,
    vault: CLAIM_VAULT,
    vaultLamports,
    ...ms,
    pools,
    totalClaimableLamports: totalClaimableLamports(pools).toString(),
    updatedAt: Date.now(),
  };
}

/**
 * Keep the first wSOL ATA create and close the vault's wSOL account once at the end.
 * Same end state (fees unwrapped into native SOL in the vault), fewer instructions.
 */
export function compactClaimInstructions(perPool: TransactionInstruction[][]): TransactionInstruction[] {
  const out: TransactionInstruction[] = [];
  let lastClose: TransactionInstruction | null = null;
  let sawWsolCreate = false;
  for (const group of perPool) {
    for (const ix of group) {
      const prog = ix.programId.toBase58();
      if (prog === TOKEN_PROGRAM && ix.data.length === 1 && ix.data[0] === 9) {
        lastClose = ix;
        continue;
      }
      const isWsolAtaCreate =
        prog === ATA_PROGRAM && ix.keys.length > 3 && ix.keys[3].pubkey.toBase58() === WSOL_MINT;
      if (isWsolAtaCreate) {
        if (sawWsolCreate) continue;
        sawWsolCreate = true;
      }
      out.push(ix);
    }
  }
  if (lastClose) out.push(lastClose);
  return out;
}

export function versionedTxSize(tx: VersionedTransaction, numSigners = 1): number {
  const m = tx.message;
  const cs = (x: number) => (x < 128 ? 1 : x < 16384 ? 2 : 3);
  const n = m.staticAccountKeys.length;
  let len = 1 + 3 + cs(n) + 32 * n + 32 + cs(m.compiledInstructions.length);
  for (const ix of m.compiledInstructions) {
    len += 1 + cs(ix.accountKeyIndexes.length) + ix.accountKeyIndexes.length + cs(ix.data.length) + ix.data.length;
  }
  len += cs(m.addressTableLookups.length);
  return cs(numSigners) + 64 * numSigners + len;
}

export function buildClaimProposalInstructions(opts: {
  creator: PublicKey;
  transactionIndex: bigint;
  inner: TransactionInstruction[];
  blockhash: string;
}): TransactionInstruction[] {
  const msPda = new PublicKey(CLAIM_MULTISIG);
  const tm = new TransactionMessage({
    payerKey: new PublicKey(CLAIM_VAULT),
    recentBlockhash: opts.blockhash,
    instructions: opts.inner,
  });
  return [
    multisig.instructions.vaultTransactionCreate({
      multisigPda: msPda,
      transactionIndex: opts.transactionIndex,
      creator: opts.creator,
      rentPayer: opts.creator,
      vaultIndex: CLAIM_VAULT_INDEX,
      ephemeralSigners: 0,
      transactionMessage: tm,
    }),
    multisig.instructions.proposalCreate({
      multisigPda: msPda,
      creator: opts.creator,
      rentPayer: opts.creator,
      transactionIndex: opts.transactionIndex,
    }),
    multisig.instructions.proposalApprove({
      multisigPda: msPda,
      member: opts.creator,
      transactionIndex: opts.transactionIndex,
    }),
  ];
}

export function compileOuter(payer: PublicKey, ixs: TransactionInstruction[], blockhash: string): VersionedTransaction {
  return new VersionedTransaction(
    new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(),
  );
}

const MAX_U64 = new BN("18446744073709551615");

async function claimIxsForPool(conn: Connection, pool: string): Promise<TransactionInstruction[]> {
  const client = new DynamicBondingCurveClient(conn, "confirmed");
  const vault = new PublicKey(CLAIM_VAULT);
  // SDK adds: idempotent create of vault base ATA + vault wSOL ATA, the claim, and a
  // close of the vault's wSOL ATA back to the vault (unwrap to native SOL).
  const tx = await client.partner.claimPartnerTradingFee({
    feeClaimer: vault,
    payer: vault,
    pool: new PublicKey(pool),
    maxBaseAmount: MAX_U64,
    maxQuoteAmount: MAX_U64,
    receiver: vault,
  });
  return tx.instructions;
}

export type BuiltProposal = {
  transactionIndex: number;
  pools: { pool: string; symbol: string; partnerQuoteFee: string }[];
  lamports: string;
  transaction: string; // base64 unsigned v0 tx
  size: number;
  innerInstructions: number;
};

export class ClaimBuildError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Build the UNSIGNED create+propose+approve transaction for the NEXT claim proposal
 * (at most 2 pools). Reads the live transactionIndex every call, and skips pools that
 * are already in a pending claim proposal, so the client calls this again after the
 * previous proposal confirms.
 */
export async function buildClaimProposals(
  creatorStr: string,
  selection?: { pools?: unknown; mints?: unknown } | null,
): Promise<{
  creator: string;
  blockhash: string;
  lastValidBlockHeight: number;
  proposal: BuiltProposal | null;
  remainingPools: number;
  remainingBatches: number;
}> {
  let creator: PublicKey;
  try {
    creator = new PublicKey(creatorStr);
  } catch {
    throw new ClaimBuildError("Invalid wallet address");
  }
  const conn = claimConnection();
  const pools = await discoverPools(conn);
  const ms = await loadMultisig(conn, new Set(pools.map((p) => p.pool)));
  const member = ms.members.find((m) => m.key === creator.toBase58());
  if (!member) throw new ClaimBuildError("This wallet isn't a member of the sol.new multisig.", 403);
  if (!hasPerm(member.mask, PERM_INITIATE)) {
    throw new ClaimBuildError("This wallet can vote but can't create proposals.", 403);
  }
  const pending = ms.proposals.filter((p) => p.isClaim && !p.stale);
  const covered = new Set(pending.flatMap((p) => p.pools));
  // A pending claim whose pools we couldn't identify: don't risk a duplicate claim.
  if (pending.some((p) => p.pools.length === 0)) {
    throw new ClaimBuildError(
      `A claim proposal (#${pending.map((p) => p.index).join(", #")}) is already pending. Approve or execute it below.`,
      409,
    );
  }
  let chosen: ClaimPool[];
  let filtered = false;
  try {
    const sel = parseClaimSelection(selection);
    filtered = sel.filtered;
    chosen = applyClaimSelection(pools, sel);
  } catch (e) {
    if (e instanceof ClaimSelectionError) throw new ClaimBuildError(e.message, 400);
    throw e;
  }
  if (filtered && chosen.length === 0) {
    throw new ClaimBuildError("None of the selected tokens have claimable fees.", 400);
  }
  const targets = chosen.filter((p) => !covered.has(p.pool));
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  if (targets.length === 0) {
    if (pending.length > 0) {
      return { creator: creator.toBase58(), blockhash, lastValidBlockHeight, proposal: null, remainingPools: 0, remainingBatches: 0 };
    }
    throw new ClaimBuildError(filtered ? "The selected tokens are already in a pending claim proposal." : "Nothing to claim right now.");
  }
  const batches = chunk(targets, MAX_POOLS_PER_PROPOSAL);
  const group = batches[0];
  const perPool: TransactionInstruction[][] = [];
  for (const p of group) perPool.push(await claimIxsForPool(conn, p.pool));
  const inner = compactClaimInstructions(perPool);
  const transactionIndex = BigInt(ms.transactionIndex + 1);
  const ixs = buildClaimProposalInstructions({ creator, transactionIndex, inner, blockhash });
  const tx = compileOuter(creator, ixs, blockhash);
  const size = versionedTxSize(tx);
  if (size > MAX_TX_BYTES) throw new ClaimBuildError(`Proposal transaction too large (${size} bytes).`, 500);
  const proposal: BuiltProposal = {
    transactionIndex: Number(transactionIndex),
    pools: group.map((p) => ({ pool: p.pool, symbol: p.symbol, partnerQuoteFee: p.partnerQuoteFee })),
    lamports: totalClaimableLamports(group).toString(),
    transaction: Buffer.from(tx.serialize()).toString("base64"),
    size,
    innerInstructions: inner.length,
  };
  return {
    creator: creator.toBase58(),
    blockhash,
    lastValidBlockHeight,
    proposal,
    remainingPools: targets.length - group.length,
    remainingBatches: batches.length - 1,
  };
}

export async function buildProposalAction(
  memberStr: string,
  index: number,
  action: "approve" | "execute",
): Promise<{ transaction: string; blockhash: string; lastValidBlockHeight: number }> {
  let member: PublicKey;
  try {
    member = new PublicKey(memberStr);
  } catch {
    throw new ClaimBuildError("Invalid wallet address");
  }
  if (!Number.isInteger(index) || index < 1) throw new ClaimBuildError("Invalid proposal index");
  const conn = claimConnection();
  const msPda = new PublicKey(CLAIM_MULTISIG);
  const ms = await loadMultisig(conn, new Set());
  const m = ms.members.find((x) => x.key === member.toBase58());
  if (!m) throw new ClaimBuildError("This wallet isn't a member of the sol.new multisig.", 403);
  const row = ms.proposals.find((p) => p.index === index);
  if (!row) throw new ClaimBuildError("Proposal not found or no longer pending.", 404);
  if (!row.isClaim) throw new ClaimBuildError("Only fee-claim proposals can be handled here. Use Squads for others.", 403);
  if (row.stale) throw new ClaimBuildError("This proposal is stale.", 409);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  let ix: TransactionInstruction;
  if (action === "approve") {
    if (row.status !== "Active") throw new ClaimBuildError("Proposal isn't waiting for approvals.", 409);
    if (row.approved.includes(member.toBase58())) throw new ClaimBuildError("You already approved this proposal.", 409);
    ix = multisig.instructions.proposalApprove({ multisigPda: msPda, member, transactionIndex: BigInt(index) });
  } else {
    if (row.status !== "Approved") throw new ClaimBuildError("Proposal needs more approvals before it can execute.", 409);
    const r = await multisig.instructions.vaultTransactionExecute({
      connection: conn,
      multisigPda: msPda,
      transactionIndex: BigInt(index),
      member,
    });
    if (r.lookupTableAccounts.length > 0) throw new ClaimBuildError("Lookup tables aren't supported here.", 400);
    ix = r.instruction;
  }
  const tx = compileOuter(member, [ix], blockhash);
  return { transaction: Buffer.from(tx.serialize()).toString("base64"), blockhash, lastValidBlockHeight };
}
