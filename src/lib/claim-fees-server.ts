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
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from "@meteora-ag/dynamic-bonding-curve-sdk";
import * as multisig from "@sqds/multisig";
import BN from "bn.js";
import { redactRpcError } from "@/lib/redact-error";
import { AEX402_MAINNET, PUBLICNODE_MAINNET, mainnetRpcEndpoints } from "@/lib/rpc-server";
import { KNOWN_POOL_ADDRESSES } from "@/lib/claim-fees-pool-addresses";
import {
  ATA_PROGRAM,
  CLAIM_CONFIGS,
  CLAIM_MULTISIG,
  CLAIM_VAULT,
  CLAIM_VAULT_INDEX,
  DBC_PROGRAM_ID,
  SQUADS_V4_PROGRAM,
  SquadAddressError,
  parseSquadAddress,
  squadVaultPda,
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
  isSolanaAddress,
  parsePoolAccount,
  sortPools,
  totalClaimableLamports,
  type ClaimOverview,
  type ClaimPool,
  type ClaimProposal,
  type ClaimSquadInfo,
  type PoolAccountLike,
  type BnLike,
} from "@/lib/claim-fees";

const PUBLIC_MAINNET = "https://api.mainnet-beta.solana.com";
const TATUM_MAINNET = "https://solana-mainnet.gateway.tatum.io";
const POCKET_MAINNET = "https://solana.api.pocket.network";

/**
 * Server RPC endpoints: api.mainnet-beta first (supports getProgramAccounts, which
 * pool discovery needs), then the app's configured server RPC, then additional
 * public account-read fallbacks. The paywalled endpoint stays last.
 * Endpoint URLs are never returned to clients or logged.
 */
export function claimRpcEndpoints(): string[] {
  let pool: string[] = [];
  try {
    pool = mainnetRpcEndpoints();
  } catch {
    pool = [];
  }
  const list = [
    process.env.CLAIM_RPC_URL?.trim() || "",
    PUBLIC_MAINNET,
    ...pool.filter((u) => u !== AEX402_MAINNET),
    TATUM_MAINNET,
    POCKET_MAINNET,
    ...pool.filter((u) => u === AEX402_MAINNET),
  ];
  return [...new Set(list.filter((u) => /^https:\/\//.test(u)))];
}

type RpcRequest = { method?: string; params?: unknown[] };
type RpcResponse = { error?: { message?: string; code?: number } | null; result?: unknown };

const RPC_COOLDOWN_MS = 60_000;
const rpcCooldowns = new Map<string, number>();

function coolingDown(url: string, method: string): boolean {
  const now = Date.now();
  const keys = [url, url + "|" + method];
  let cooling = false;
  for (const key of keys) {
    const until = rpcCooldowns.get(key);
    if (until === undefined) continue;
    if (until > now) cooling = true;
    else rpcCooldowns.delete(key);
  }
  return cooling;
}

function coolDown(url: string, method: string, wholeEndpoint: boolean): void {
  rpcCooldowns.set(wholeEndpoint ? url : url + "|" + method, Date.now() + RPC_COOLDOWN_MS);
}

/** Try each endpoint until one serves the request; remember unavailable ones briefly. */
const makeFailoverFetch = (recordedFallback = false): typeof fetch => async (_input, init) => {
  const configured = claimRpcEndpoints();
  let request: RpcRequest | null = null;
  try {
    if (typeof init?.body === "string") {
      const parsed = JSON.parse(init.body) as RpcRequest;
      if (parsed && !Array.isArray(parsed)) request = parsed;
    }
  } catch {
    // Non-JSON or batched requests retain their original behavior.
  }
  const method = request?.method || "";
  const readOnly = method.startsWith("get");
  const multiple = method === "getMultipleAccounts" && Array.isArray(request?.params?.[0])
    ? (request!.params![0] as unknown[]).length
    : 0;
  const endpoints = configured.filter((u) => {
    if (u === PUBLICNODE_MAINNET && multiple > 10) return false;
    // These additional public providers serve individual accounts only.
    if (method === "getProgramAccounts" && (u === TATUM_MAINNET || u === POCKET_MAINNET)) return false;
    // The default vault has a recorded-token fallback; don't wait on the paywalled RPC.
    if (method === "getProgramAccounts" && recordedFallback && u === AEX402_MAINNET) return false;
    return true;
  });
  let eligible = endpoints;
  const active = eligible.filter((u) => !coolingDown(u, method));
  // If discovery recently failed, let the recorded-token fallback run immediately.
  if (active.length === 0 && method === "getProgramAccounts") {
    throw new Error("Pool discovery RPC unavailable");
  }
  if (active.length > 0) eligible = active;

  let last: Response | null = null;
  let lastErr: unknown = null;
  for (const url of eligible) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const text = await res.text();
        let parsed: RpcResponse | RpcResponse[] | null = null;
        try {
          parsed = JSON.parse(text) as RpcResponse | RpcResponse[];
        } catch {
          lastErr = new Error("Invalid RPC response");
          coolDown(url, method, false);
          continue;
        }
        const errors = (Array.isArray(parsed) ? parsed : [parsed])
          .map((p) => p?.error)
          .filter((e): e is { message?: string; code?: number } => !!e);
        const response = new Response(text, { status: res.status, headers: { "content-type": "application/json" } });
        const failover = errors.some((e) =>
          readOnly ||
          e.code === 429 ||
          e.code === -32099 ||
          /(blocked|forbidden|unavailable|personal token|rate|limit)/i.test(String(e.message ?? "")),
        );
        if (failover) {
          last = response;
          coolDown(url, method, false);
          continue;
        }
        if (!parsed) {
          lastErr = new Error("Invalid RPC response");
          continue;
        }
        return response;
      }
      const body = await res.text();
      const emptyBody = [204, 205, 304].includes(res.status);
      last = new Response(emptyBody ? null : body, { status: res.status, statusText: res.statusText });
      const retry = [400, 401, 402, 403, 404, 408, 429].includes(res.status) || res.status >= 500;
      if (!retry && !readOnly) break;
      coolDown(
        url,
        method,
        [401, 402, 429].includes(res.status) ||
          res.status >= 500 ||
          (res.status === 403 && url !== PUBLICNODE_MAINNET),
      );
    } catch (e) {
      lastErr = e;
      coolDown(url, method, true);
    }
  }
  if (last) {
    return last;
  }
  throw new Error(lastErr ? "RPC request failed" : "No RPC endpoint configured");
};

const claimConnections = new WeakSet<Connection>();
const failoverFetch = makeFailoverFetch();
const recordedFailoverFetch = makeFailoverFetch(true);

export function claimConnection(): Connection {
  const conn = new Connection(claimRpcEndpoints()[0] || PUBLIC_MAINNET, {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: failoverFetch,
  });
  claimConnections.add(conn);
  return conn;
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

/** PoolConfig.fee_claimer offset: 8-byte discriminator + quote_mint (32). */
const CONFIG_FEE_CLAIMER_OFFSET = 40;
const MAX_CUSTOM_CONFIGS = 25;

type RawPool = { publicKey: PublicKey; account: PoolAccountLike & { creator?: PublicKey; creatorQuoteFee?: BnLike; creatorBaseFee?: BnLike } };

/**
 * Pools whose fees belong to a user-supplied Squads vault:
 *  - partner trading fees of every DBC config whose fee claimer is the vault
 *  - creator trading fees of every DBC pool whose creator is the vault
 */
export async function discoverPoolsForVault(conn: Connection, vault: string): Promise<ClaimPool[]> {
  const client = new DynamicBondingCurveClient(conn, "confirmed");
  const out: ClaimPool[] = [];
  const configs = await conn.getProgramAccounts(new PublicKey(DBC_PROGRAM_ID), {
    filters: [{ memcmp: { offset: CONFIG_FEE_CLAIMER_OFFSET, bytes: vault } }],
    dataSlice: { offset: 0, length: 0 },
  });
  for (const [i, c] of configs.slice(0, MAX_CUSTOM_CONFIGS).entries()) {
    const known = CLAIM_CONFIGS.find((k) => k.key === c.pubkey.toBase58());
    const pools = (await client.state.getPoolsByConfig(c.pubkey)) as unknown as RawPool[];
    for (const p of pools) {
      const row = parsePoolAccount(p.publicKey, p.account, known?.label ?? (configs.length > 1 ? `partner ${i + 1}` : "partner"));
      row.feeKind = "partner";
      out.push(row);
    }
  }
  const created = (await client.state.getPoolsByCreator(new PublicKey(vault))) as unknown as RawPool[];
  for (const p of created) {
    const pool = p.publicKey.toBase58();
    const quote = BigInt(p.account.creatorQuoteFee?.toString() ?? "0");
    const base = BigInt(p.account.creatorBaseFee?.toString() ?? "0");
    if (quote === BigInt(0) && base === BigInt(0)) continue;
    out.push({
      pool,
      config: p.account.config.toBase58(),
      configLabel: "creator",
      baseMint: p.account.baseMint.toBase58(),
      name: "",
      symbol: "",
      icon: null,
      partnerQuoteFee: quote.toString(),
      partnerBaseFee: base.toString(),
      graduated: Number(p.account.isMigrated) === 1,
      feeKind: "creator",
    });
  }
  const sorted = sortPools(out);
  const names = await tokenNames([...new Set(sorted.map((p) => p.baseMint))]);
  for (const p of sorted) {
    const n = names.get(p.baseMint);
    if (n) {
      p.name = n.name;
      p.symbol = n.symbol;
      p.icon = n.icon;
    }
  }
  return sorted;
}

const derivedPoolCache = new Map<string, PublicKey>();

/** Union of server-side launch reservations, launch records and published tokens. */
async function recordedMainnetMints(): Promise<string[]> {
  const { db } = await import("@/lib/db");
  const queries = [
    "SELECT mint_address AS mint FROM tokens WHERE mint_address IS NOT NULL AND (network IS NULL OR network IN ('mainnet', 'mainnet-beta'))",
    "SELECT mint FROM curve_launches WHERE mint IS NOT NULL",
    "SELECT mint FROM curve_launch_records WHERE mint IS NOT NULL",
  ];
  const results = await Promise.allSettled(queries.map((sql) => db.execute(sql)));
  const mints = new Set<string>();
  for (const [i, result] of results.entries()) {
    if (result.status === "rejected") {
      const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
      if (i > 0 && /no such table/i.test(message)) continue;
      throw result.reason;
    }
    for (const row of result.value.rows) {
      const mint = String(row.mint ?? "");
      if (isSolanaAddress(mint)) mints.add(mint);
    }
  }
  return [...mints];
}

function candidatePool(mint: string, config: string, index: number): PublicKey {
  const key = mint + ":" + config;
  const cached = derivedPoolCache.get(key);
  if (cached) return cached;
  const known = Object.prototype.hasOwnProperty.call(KNOWN_POOL_ADDRESSES, mint)
    ? KNOWN_POOL_ADDRESSES[mint][index]
    : undefined;
  const pool = known
    ? new PublicKey(known)
    : deriveDbcPoolAddress(new PublicKey(WSOL_MINT), new PublicKey(mint), new PublicKey(config));
  derivedPoolCache.set(key, pool);
  return pool;
}

/**
 * When no server RPC supports getProgramAccounts, locate sol.new pools from the
 * tokens recorded before launch. Every candidate is still read and verified on-chain.
 */
async function discoverRecordedPools(
  conn: Connection,
  client: DynamicBondingCurveClient,
): Promise<ClaimPool[]> {
  const configKeys = CLAIM_CONFIGS.map((c) => new PublicKey(c.key));
  const [mints, configAccounts] = await Promise.all([
    recordedMainnetMints(),
    conn.getMultipleAccountsInfo(configKeys, "confirmed"),
  ]);
  if (mints.length === 0) throw new Error("No recorded tokens for pool discovery");
  if (configAccounts.length !== configKeys.length) throw new Error("Incomplete config response");

  const decoder = client.state.getProgram().coder as unknown as {
    accounts: { decode<T>(name: string, data: Buffer): T };
  };
  const configs: { key: string; feeClaimer: string }[] = [];
  const active: { key: string; label: string; index: number }[] = [];
  for (const [i, cfg] of CLAIM_CONFIGS.entries()) {
    const info = configAccounts[i];
    if (!info) continue;
    if (info.owner.toBase58() !== DBC_PROGRAM_ID) throw new Error("Unexpected pool config owner");
    const pc = decoder.accounts.decode<{ feeClaimer: PublicKey; quoteMint: PublicKey }>("poolConfig", info.data);
    const feeClaimer = pc.feeClaimer.toBase58();
    configs.push({ key: cfg.key, feeClaimer });
    if (feeClaimer !== CLAIM_VAULT) continue;
    if (pc.quoteMint.toBase58() !== WSOL_MINT) throw new Error("Unsupported pool config quote mint");
    active.push({ ...cfg, index: i });
  }

  const candidates: { key: PublicKey; mint: string; config: string; label: string }[] = [];
  for (const mint of mints) {
    for (const cfg of active) {
      candidates.push({
        key: candidatePool(mint, cfg.key, cfg.index),
        mint,
        config: cfg.key,
        label: cfg.label,
      });
    }
  }

  type Accounts = Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>;
  const readChunk = async (keys: PublicKey[]): Promise<Accounts> => {
    try {
      return await conn.getMultipleAccountsInfo(keys, "confirmed");
    } catch (e) {
      if (keys.length <= 10) throw e;
      // PublicNode supports at most 10 accounts per getMultipleAccounts call.
      const out: Accounts = [];
      for (let i = 0; i < keys.length; i += 50) {
        const smaller = chunk(keys.slice(i, i + 50), 10);
        const parts = await Promise.all(smaller.map((part) => conn.getMultipleAccountsInfo(part, "confirmed")));
        for (const part of parts) out.push(...part);
      }
      return out;
    }
  };

  const all: ClaimPool[] = [];
  const keys = candidates.map((c) => c.key);
  const groups = chunk(keys, 100);
  // Limit concurrency to avoid overwhelming public RPCs.
  for (let i = 0; i < groups.length; i += 5) {
    const batch = groups.slice(i, i + 5);
    const results = await Promise.all(batch.map(readChunk));
    for (const [j, accounts] of results.entries()) {
      if (accounts.length !== batch[j].length) throw new Error("Incomplete pool response");
      for (const [k, info] of accounts.entries()) {
        if (!info || info.owner.toBase58() !== DBC_PROGRAM_ID) continue;
        const c = candidates[(i + j) * 100 + k];
        const account = decoder.accounts.decode<RawPool["account"]>("virtualPool", info.data);
        if (account.config.toBase58() !== c.config || account.baseMint.toBase58() !== c.mint) {
          throw new Error("Unexpected pool account");
        }
        all.push(parsePoolAccount(c.key, account, c.label));
      }
    }
  }
  return finishDiscovery(sortPools(filterOwnedPools(all, configs)));
}

export async function discoverPools(conn: Connection): Promise<ClaimPool[]> {
  // Test connections and custom connections retain their supplied transport.
  const discoveryConn = claimConnections.has(conn)
    ? new Connection(claimRpcEndpoints()[0] || PUBLIC_MAINNET, {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
        fetch: recordedFailoverFetch,
      })
    : conn;
  const client = new DynamicBondingCurveClient(discoveryConn, "confirmed");
  const configs: { key: string; feeClaimer: string }[] = [];
  const all: ClaimPool[] = [];
  try {
    for (const cfg of CLAIM_CONFIGS) {
      const key = new PublicKey(cfg.key);
      const pc = await client.state.getPoolConfig(key);
      if (!pc) continue;
      configs.push({ key: cfg.key, feeClaimer: pc.feeClaimer.toBase58() });
      const pools = await client.state.getPoolsByConfig(key);
      for (const p of pools) all.push(parsePoolAccount(p.publicKey, p.account, cfg.label));
    }
  } catch (e) {
    console.warn("[claim-fees] RPC pool discovery failed; using recorded tokens:", redactRpcError(e, "unknown"));
    return discoverRecordedPools(conn, client);
  }
  return finishDiscovery(sortPools(filterOwnedPools(all, configs)));
}

async function finishDiscovery(owned: ClaimPool[]): Promise<ClaimPool[]> {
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

export async function loadMultisig(conn: Connection, knownPools: Set<string>, multisigAddress: string = CLAIM_MULTISIG) {
  const msPda = new PublicKey(multisigAddress);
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

/** Account owner via a data-sliced getAccountInfo (Squads multisig accounts are large). */
async function accountOwner(conn: Connection, address: string): Promise<string | null> {
  const res = await conn.getAccountInfoAndContext(new PublicKey(address), {
    commitment: "confirmed",
    dataSlice: { offset: 0, length: 0 },
  });
  return res.value ? res.value.owner.toBase58() : null;
}

const MAX_VAULT_INDEX_SCAN = 5;

/** Find which vault index of `multisigPda` equals `vault`, or null. */
function vaultIndexOf(multisigPda: string, vault: string): number | null {
  for (let i = 0; i < MAX_VAULT_INDEX_SCAN; i++) {
    if (squadVaultPda(multisigPda, i) === vault) return i;
  }
  return null;
}

/** Candidate multisigs for a connected wallet: Squads API index + sol.new saved multisigs. */
async function candidateMultisigs(member: string): Promise<string[]> {
  const out = new Set<string>();
  try {
    const res = await fetch(`https://v4-api.squads.so/multisigs/${member}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const arr = (await res.json()) as { address?: string }[];
      for (const m of Array.isArray(arr) ? arr : []) if (m?.address) out.add(m.address);
    }
  } catch {
    // optional lookup
  }
  try {
    const { getWalletMultisigs } = await import("@/lib/db");
    const rows = await getWalletMultisigs(member);
    for (const r of rows.rows as unknown as { multisig_pda?: string }[]) {
      if (r?.multisig_pda) out.add(String(r.multisig_pda));
    }
  } catch {
    // optional lookup
  }
  return [...out].filter((a) => {
    try {
      return new PublicKey(a).toBase58() === a;
    } catch {
      return false;
    }
  });
}

/**
 * Resolve an optional user-supplied Squads address.
 *  - empty => null (default sol.new fee multisig)
 *  - Squads v4 multisig account => its vault (index 0)
 *  - otherwise treated as a vault address; the multisig is recovered when the vault
 *    belongs to sol.new's multisig or to one of the connected wallet's multisigs.
 */
export async function resolveSquad(
  conn: Connection,
  input: unknown,
  memberHint?: string | null,
): Promise<ClaimSquadInfo | null> {
  const addr = parseSquadAddress(input);
  if (!addr) return null;
  const owner = await accountOwner(conn, addr);
  if (owner === SQUADS_V4_PROGRAM) {
    const vault = squadVaultPda(addr, 0);
    return {
      input: addr,
      kind: "multisig",
      multisig: addr,
      vault,
      vaultIndex: 0,
      resolvedFromMultisig: true,
      isDefault: addr === CLAIM_MULTISIG,
    };
  }
  const base = {
    input: addr,
    kind: "vault" as const,
    vault: addr,
    resolvedFromMultisig: false,
  };
  const ownIdx = vaultIndexOf(CLAIM_MULTISIG, addr);
  if (ownIdx !== null) {
    return { ...base, multisig: CLAIM_MULTISIG, vaultIndex: ownIdx, isDefault: ownIdx === CLAIM_VAULT_INDEX };
  }
  if (memberHint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(memberHint)) {
    for (const ms of await candidateMultisigs(memberHint)) {
      const idx = vaultIndexOf(ms, addr);
      if (idx !== null) return { ...base, multisig: ms, vaultIndex: idx, isDefault: false };
    }
  }
  return { ...base, multisig: null, vaultIndex: 0, isDefault: false };
}

const EMPTY_MS = {
  threshold: 0,
  transactionIndex: 0,
  staleTransactionIndex: 0,
  members: [] as { key: string; mask: number }[],
  proposals: [] as ClaimProposal[],
};

export async function loadOverview(
  squadInput?: unknown,
  memberHint?: string | null,
): Promise<ClaimOverview> {
  const conn = claimConnection();
  let squad: ClaimSquadInfo | null = null;
  try {
    squad = await resolveSquad(conn, squadInput, memberHint);
  } catch (e) {
    if (e instanceof SquadAddressError) throw new ClaimBuildError(e.message, 400);
    throw e;
  }
  const custom = !!squad && !squad.isDefault;
  const vault = custom ? squad!.vault : CLAIM_VAULT;
  const multisigAddr = custom ? squad!.multisig : CLAIM_MULTISIG;
  const pools = custom ? await discoverPoolsForVault(conn, vault) : await discoverPools(conn);
  const [vaultLamports, ms] = await Promise.all([
    conn.getBalance(new PublicKey(vault)),
    multisigAddr ? loadMultisig(conn, new Set(pools.map((p) => p.pool)), multisigAddr) : Promise.resolve(EMPTY_MS),
  ]);
  return {
    multisig: multisigAddr,
    squad,
    vault,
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
  /** Defaults to sol.new's fee multisig / vault 0. */
  multisig?: string;
  vault?: string;
  vaultIndex?: number;
}): TransactionInstruction[] {
  const msPda = new PublicKey(opts.multisig ?? CLAIM_MULTISIG);
  const tm = new TransactionMessage({
    payerKey: new PublicKey(opts.vault ?? CLAIM_VAULT),
    recentBlockhash: opts.blockhash,
    instructions: opts.inner,
  });
  return [
    multisig.instructions.vaultTransactionCreate({
      multisigPda: msPda,
      transactionIndex: opts.transactionIndex,
      creator: opts.creator,
      rentPayer: opts.creator,
      vaultIndex: opts.vaultIndex ?? CLAIM_VAULT_INDEX,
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

async function claimIxsForPool(
  conn: Connection,
  pool: string,
  vaultStr: string = CLAIM_VAULT,
  feeKind: "partner" | "creator" = "partner",
): Promise<TransactionInstruction[]> {
  const client = new DynamicBondingCurveClient(conn, "confirmed");
  const vault = new PublicKey(vaultStr);
  if (feeKind === "creator") {
    // Creator trading fee: the pool creator (the vault) must sign; fees go to the vault.
    const tx = await client.creator.claimCreatorTradingFee({
      creator: vault,
      payer: vault,
      pool: new PublicKey(pool),
      maxBaseAmount: MAX_U64,
      maxQuoteAmount: MAX_U64,
      receiver: vault,
    });
    return tx.instructions;
  }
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
  selection?: { pools?: unknown; mints?: unknown; squad?: unknown } | null,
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
  const resolved = await resolveTarget(conn, selection?.squad, creator.toBase58());
  const custom = resolved.custom;
  if (!resolved.multisig) throw new ClaimBuildError(VAULT_ONLY_HINT, 400);
  const target = { multisig: resolved.multisig, vault: resolved.vault, vaultIndex: resolved.vaultIndex };
  const pools = custom ? await discoverPoolsForVault(conn, target.vault) : await discoverPools(conn);
  const ms = await loadMultisig(conn, new Set(pools.map((p) => p.pool)), target.multisig);
  const member = ms.members.find((m) => m.key === creator.toBase58());
  if (!member) {
    throw new ClaimBuildError(
      custom ? "This wallet isn't a member of that Squads multisig." : "This wallet isn't a member of the sol.new multisig.",
      403,
    );
  }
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
  for (const p of group) perPool.push(await claimIxsForPool(conn, p.pool, target.vault, p.feeKind ?? "partner"));
  const inner = compactClaimInstructions(perPool);
  const transactionIndex = BigInt(ms.transactionIndex + 1);
  const ixs = buildClaimProposalInstructions({ creator, transactionIndex, inner, blockhash, ...target });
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

/** Resolve the multisig/vault a request targets. Throws ClaimBuildError(400) for bad input. */
async function resolveTarget(
  conn: Connection,
  squadInput: unknown,
  memberHint?: string | null,
): Promise<{ custom: boolean; multisig: string | null; vault: string; vaultIndex: number; squad: ClaimSquadInfo | null }> {
  let squad: ClaimSquadInfo | null = null;
  try {
    squad = await resolveSquad(conn, squadInput, memberHint);
  } catch (e) {
    if (e instanceof SquadAddressError) throw new ClaimBuildError(e.message, 400);
    throw e;
  }
  const custom = !!squad && !squad.isDefault;
  if (!custom) {
    return { custom: false, multisig: CLAIM_MULTISIG, vault: CLAIM_VAULT, vaultIndex: CLAIM_VAULT_INDEX, squad };
  }
  return { custom: true, multisig: squad!.multisig, vault: squad!.vault, vaultIndex: squad!.vaultIndex, squad };
}

const VAULT_ONLY_HINT =
  "Claiming needs the Squads vault to sign. Paste the Squads multisig address (not the vault address) so a proposal can be created.";

export async function buildProposalAction(
  memberStr: string,
  index: number,
  action: "approve" | "execute",
  squadInput?: unknown,
): Promise<{ transaction: string; blockhash: string; lastValidBlockHeight: number }> {
  let member: PublicKey;
  try {
    member = new PublicKey(memberStr);
  } catch {
    throw new ClaimBuildError("Invalid wallet address");
  }
  if (!Number.isInteger(index) || index < 1) throw new ClaimBuildError("Invalid proposal index");
  const conn = claimConnection();
  const target = await resolveTarget(conn, squadInput, member.toBase58());
  if (!target.multisig) throw new ClaimBuildError(VAULT_ONLY_HINT, 400);
  const msPda = new PublicKey(target.multisig);
  const pools = target.custom ? await discoverPoolsForVault(conn, target.vault) : await discoverPools(conn);
  const ms = await loadMultisig(conn, new Set(pools.map((p) => p.pool)), target.multisig);
  const m = ms.members.find((x) => x.key === member.toBase58());
  if (!m) {
    throw new ClaimBuildError(
      target.custom ? "This wallet isn't a member of that Squads multisig." : "This wallet isn't a member of the sol.new multisig.",
      403,
    );
  }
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
