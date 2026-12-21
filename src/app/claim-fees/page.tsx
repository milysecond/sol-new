"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Buffer } from "buffer";
import {
  ConnectionProvider,
  WalletProvider,
  useWallet,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider, WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { VersionedTransaction } from "@solana/web3.js";
import { ExternalLink, RefreshCw, Search } from "lucide-react";
import "@solana/wallet-adapter-react-ui/styles.css";
import {
  PERM_EXECUTE,
  PERM_INITIATE,
  PERM_VOTE,
  formatSolGrouped,
  hasPerm,
  isClaimable,
  memberOf,
  poolMatchesQuery,
  shortKey,
  totalClaimableLamports,
  type ClaimOverview,
  type ClaimPool,
  type ClaimProposal,
} from "@/lib/claim-fees";
import { btnPrimary, btnSecondary } from "@/lib/ui-buttons";

if (typeof window !== "undefined") {
  const w = window as unknown as { Buffer?: unknown };
  if (!w.Buffer) w.Buffer = Buffer;
}

const SOLSCAN = "https://solscan.io";

type Note = { kind: "ok" | "err" | "info"; text: string; sig?: string } | null;

function b64ToTx(b64: string): VersionedTransaction {
  return VersionedTransaction.deserialize(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function sendSigned(tx: VersionedTransaction): Promise<string> {
  const raw = tx.serialize();
  let bin = "";
  for (const b of raw) bin += String.fromCharCode(b);
  const res = await postJson<{ signature?: string }>("/api/tx/send", { transaction: btoa(bin) });
  if (!res.signature) throw new Error("No signature returned");
  return res.signature;
}

async function waitConfirmed(sig: string, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`/api/claim-fees/status?sig=${encodeURIComponent(sig)}`, { cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as { status?: string | null; err?: unknown };
    if (j.err) throw new Error("Transaction failed on-chain");
    if (j.status === "confirmed" || j.status === "finalized") return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Timed out waiting for confirmation. Check Solscan.");
}

function ClaimApp() {
  const { publicKey, connected, signTransaction, disconnect } = useWallet();
  const me = publicKey?.toBase58() ?? null;
  const [data, setData] = useState<ClaimOverview | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  /** Pool addresses the user has ticked. null until the first load, then defaults to every claimable pool. */
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/claim-fees", { cache: "no-store" });
      const j = (await res.json()) as ClaimOverview & { error?: string };
      if (!res.ok) throw new Error(j.error || "Couldn't load");
      setData(j);
      setLoadErr(null);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Couldn't load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const member = data ? memberOf(data.members, me) : null;
  const claimable = useMemo(() => (data ? data.pools.filter(isClaimable) : []), [data]);
  const pendingClaims = data ? data.proposals.filter((p) => p.isClaim && !p.stale) : [];
  const coveredPools = new Set(pendingClaims.flatMap((p) => p.pools));
  const unknownPending = pendingClaims.some((p) => p.pools.length === 0);
  const coveredKey = [...coveredPools].sort().join(",");
  const uncovered = useMemo(
    () => (unknownPending ? [] : claimable.filter((p) => !coveredKey.split(",").includes(p.pool))),
    [claimable, unknownPending, coveredKey],
  );
  const nothingToPropose = uncovered.length === 0;
  const uncoveredIds = useMemo(() => new Set(uncovered.map((p) => p.pool)), [uncovered]);
  // Drop pools that are no longer claimable (or are now in a pending proposal) from the selection.
  useEffect(() => {
    if (!data) return;
    setSelected((prev) => {
      if (prev === null) return new Set(uncoveredIds);
      const next = new Set([...prev].filter((id) => uncoveredIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [data, uncoveredIds]);
  const selectedPools = useMemo(
    () => (selected ? uncovered.filter((p) => selected.has(p.pool)) : uncovered),
    [selected, uncovered],
  );
  const selectedLamports = totalClaimableLamports(selectedPools);
  const allSelected = uncovered.length > 0 && selectedPools.length === uncovered.length;
  const visiblePools = useMemo(() => (data ? data.pools.filter((p) => poolMatchesQuery(p, query)) : []), [data, query]);
  const togglePool = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev ?? uncoveredIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const signAndSend = async (b64: string): Promise<string> => {
    if (!signTransaction) throw new Error("This wallet can't sign transactions");
    const signed = (await signTransaction(b64ToTx(b64))) as VersionedTransaction;
    const sig = await sendSigned(signed);
    await waitConfirmed(sig);
    return sig;
  };

  const createProposals = async (only?: ClaimPool[]) => {
    if (!me) return;
    const chosen = only ?? selectedPools;
    if (chosen.length === 0) {
      setNote({ kind: "err", text: "Select at least one token to claim." });
      return;
    }
    // Only send a filter when the user picked a subset, so "all" keeps the original behaviour.
    const filter = only || chosen.length !== uncovered.length ? { pools: chosen.map((p) => p.pool) } : {};
    setBusy("create");
    setNote({ kind: "info", text: "Building proposal…" });
    let last = "";
    let created = 0;
    try {
      // Build one proposal at a time: the server reads the live transaction index
      // and skips pools already covered by a pending claim proposal.
      for (let guard = 0; guard < 10; guard++) {
        const built = await postJson<{
          proposal: { transactionIndex: number; transaction: string } | null;
          remainingBatches: number;
        }>("/api/claim-fees/build", { action: "create", creator: me, ...filter });
        if (!built.proposal) break;
        setNote({
          kind: "info",
          text: `Approve proposal #${built.proposal.transactionIndex} in your wallet…`,
        });
        last = await signAndSend(built.proposal.transaction);
        created++;
        if (built.remainingBatches === 0) break;
      }
      setNote({
        kind: "ok",
        text: `Created ${created} claim proposal${created === 1 ? "" : "s"}. A second member must approve, then execute.`,
        sig: last,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed";
      setNote({
        kind: "err",
        text: created > 0 ? `Created ${created} proposal${created === 1 ? "" : "s"}, then stopped: ${msg}` : msg,
        sig: last || undefined,
      });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const act = async (p: ClaimProposal, action: "approve" | "execute") => {
    if (!me) return;
    setBusy(`${action}-${p.index}`);
    setNote({ kind: "info", text: `Approve ${action} of #${p.index} in your wallet…` });
    try {
      const built = await postJson<{ transaction: string }>("/api/claim-fees/build", {
        action,
        member: me,
        index: p.index,
      });
      const sig = await signAndSend(built.transaction);
      setNote({
        kind: "ok",
        text: action === "approve" ? `Approved #${p.index}.` : `Executed #${p.index}. Fees are in the vault.`,
        sig,
      });
      await load();
    } catch (e) {
      setNote({ kind: "err", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(null);
    }
  };

  const card = "rounded-2xl border border-black/10 dark:border-white/10 p-4";

  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 pt-5">
        <div>
          <h1 className="text-xl font-bold">Claim curve fees</h1>
          <p className="text-xs text-gray-500 dark:text-white/50">sol.new multisig · 2 of 3</p>
        </div>
        <div className="claim-wallet-btn">
          <WalletMultiButton />
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl space-y-4 px-4 py-5 pb-16">
        {loadErr && <div className={`${card} text-sm text-red-600`}>{loadErr}</div>}

        <section className={`${card} grid grid-cols-2 gap-3`}>
          <div>
            <div className="text-xs text-gray-500 dark:text-white/50">Total claimable</div>
            <div className="text-2xl font-bold" data-testid="total-claimable">
              {data ? `${formatSolGrouped(data.totalClaimableLamports)} SOL` : loading ? "…" : "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-gray-500 dark:text-white/50">Vault balance</div>
            <div className="text-2xl font-bold" data-testid="vault-balance">
              {data ? `${formatSolGrouped(data.vaultLamports)} SOL` : loading ? "…" : "—"}
            </div>
            {data && (
              <a
                className="text-xs text-gray-500 underline dark:text-white/50"
                href={`${SOLSCAN}/account/${data.vault}`}
                target="_blank"
                rel="noreferrer"
              >
                {shortKey(data.vault)}
              </a>
            )}
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Tokens</h2>
            <button className="text-xs text-gray-500 dark:text-white/50 inline-flex items-center gap-1" onClick={() => void load()}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
          {data && data.pools.length === 0 && <div className={`${card} text-sm`}>No pools found.</div>}
          {data && data.pools.length > 3 && (
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, symbol or mint"
                aria-label="Search tokens"
                data-testid="token-search"
                className="w-full rounded-xl border border-black/10 dark:border-white/15 bg-transparent py-2 pl-9 pr-3 text-sm outline-none focus:border-black/30 dark:focus:border-white/40"
              />
            </label>
          )}
          {uncovered.length > 0 && (
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-white/50">
              <span data-testid="selection-count">
                {selectedPools.length} of {uncovered.length} claimable selected
              </span>
              <div className="flex gap-3">
                <button
                  className="underline disabled:no-underline disabled:opacity-40"
                  disabled={allSelected}
                  onClick={() => setSelected(new Set(uncoveredIds))}
                  data-testid="select-all"
                >
                  Select all
                </button>
                <button
                  className="underline disabled:no-underline disabled:opacity-40"
                  disabled={selectedPools.length === 0}
                  onClick={() => setSelected(new Set())}
                  data-testid="clear-selection"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
          {data && data.pools.length > 0 && visiblePools.length === 0 && (
            <div className={`${card} text-sm text-gray-500 dark:text-white/50`}>No tokens match “{query}”.</div>
          )}
          <ul className="space-y-2" data-testid="pool-list">
            {visiblePools.map((p) => {
              const selectable = uncoveredIds.has(p.pool);
              const checked = selectable && (selected ? selected.has(p.pool) : true);
              const pendingHere = coveredPools.has(p.pool);
              return (
              <li
                key={p.pool}
                className={`${card} flex items-center gap-3 ${checked ? "border-black/40 dark:border-white/40" : ""}`}
                data-selected={checked ? "true" : "false"}
              >
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-black dark:accent-white disabled:opacity-30"
                  checked={checked}
                  disabled={!selectable}
                  onChange={() => togglePool(p.pool)}
                  aria-label={`Select ${p.name || p.symbol || shortKey(p.baseMint)}`}
                  data-testid="pool-checkbox"
                />
                {p.icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.icon} alt="" className="h-10 w-10 rounded-full object-cover" />
                ) : (
                  <div className="h-10 w-10 rounded-full bg-black/5 dark:bg-white/10" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">
                    {p.name || shortKey(p.baseMint)} {p.symbol && <span className="text-gray-500 dark:text-white/50">{p.symbol}</span>}
                  </div>
                  <div className="flex flex-wrap gap-x-3 text-xs text-gray-500 dark:text-white/50">
                    <span>Partner fee · config {p.configLabel}</span>
                    <span>{shortKey(p.baseMint)}</span>
                    {pendingHere && <span className="text-amber-600">In pending proposal</span>}
                    <span>{p.graduated ? "Graduated" : "On curve"}</span>
                    <a className="inline-flex items-center gap-0.5 underline" href={`${SOLSCAN}/token/${p.baseMint}`} target="_blank" rel="noreferrer">
                      Solscan <ExternalLink className="h-3 w-3" />
                    </a>
                    <a className="inline-flex items-center gap-0.5 underline" href={`https://jup.ag/tokens/${p.baseMint}`} target="_blank" rel="noreferrer">
                      Jupiter <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <div className="text-right font-semibold whitespace-nowrap">{formatSolGrouped(p.partnerQuoteFee)} SOL</div>
                  {selectable && (
                    <button
                      className="rounded-full border border-black/15 dark:border-white/20 px-3 py-1 text-xs font-semibold disabled:opacity-40"
                      disabled={
                        !member || !hasPerm(member.mask, PERM_INITIATE) || busy !== null
                      }
                      onClick={() => void createProposals([p])}
                      data-testid="claim-one"
                    >
                      Claim
                    </button>
                  )}
                </div>
              </li>
              );
            })}
          </ul>
        </section>

        <section className={`${card} space-y-3`}>
          {!connected && <p className="text-sm text-gray-500 dark:text-white/50">Connect a multisig member wallet to create a claim proposal.</p>}
          {connected && !member && (
            <p className="text-sm text-amber-600">Wallet {shortKey(me || "")} isn&apos;t a member of this multisig.</p>
          )}
          {member && (
            <p className="text-sm text-gray-500 dark:text-white/50">
              Connected as {shortKey(member.key)} ·{" "}
              {[hasPerm(member.mask, PERM_INITIATE) && "propose", hasPerm(member.mask, PERM_VOTE) && "vote", hasPerm(member.mask, PERM_EXECUTE) && "execute"]
                .filter(Boolean)
                .join(", ")}
            </p>
          )}
          <button
            className={`${btnPrimary} w-full`}
            disabled={
              !member ||
              !hasPerm(member.mask, PERM_INITIATE) ||
              nothingToPropose ||
              selectedPools.length === 0 ||
              busy !== null
            }
            onClick={() => void createProposals()}
            data-testid="claim-selected"
          >
            {busy === "create"
              ? "Working…"
              : nothingToPropose && pendingClaims.length > 0
                ? "Claim proposal pending"
                : nothingToPropose
                  ? "Nothing to claim"
                  : selectedPools.length === 0
                    ? "Select a token to claim"
                    : `Claim ${allSelected ? "all" : "selected"} (${selectedPools.length} token${selectedPools.length === 1 ? "" : "s"} — ${formatSolGrouped(selectedLamports)} SOL)`}
          </button>
          <p className="text-xs text-gray-500 dark:text-white/50">
            The wallet creating proposals pays the proposal rent and fees: keep about 0.01 SOL in it.
          </p>
          {selectedPools.length > 2 && (
            <p className="text-xs text-gray-500 dark:text-white/50">
              {selectedPools.length} tokens need {Math.ceil(selectedPools.length / 2)} proposals (max 2 tokens per transaction). You&apos;ll sign each one.
            </p>
          )}
          {connected && (
            <button className="text-xs underline text-gray-500 dark:text-white/50" onClick={() => void disconnect()}>
              Disconnect
            </button>
          )}
        </section>

        {note && (
          <div
            className={`${card} text-sm ${
              note.kind === "err" ? "text-red-600" : note.kind === "ok" ? "text-emerald-600" : ""
            }`}
            role="status"
          >
            {note.text}{" "}
            {note.sig && (
              <a className="underline" href={`${SOLSCAN}/tx/${note.sig}`} target="_blank" rel="noreferrer">
                View tx
              </a>
            )}
          </div>
        )}

        <section className="space-y-2">
          <h2 className="font-semibold">Pending proposals</h2>
          {data && data.proposals.length === 0 && <div className={`${card} text-sm text-gray-500 dark:text-white/50`}>None.</div>}
          <ul className="space-y-2">
            {data?.proposals.map((p) => {
              const approvedByMe = !!me && p.approved.includes(me);
              const canAct = p.isClaim && !p.stale;
              return (
                <li key={p.index} className={`${card} space-y-2`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold">
                      #{p.index} {p.isClaim ? "· Claim curve fees" : `· ${p.kind === "config" ? "Config change" : "Other"}`}
                    </div>
                    <span className="text-xs rounded-full border border-black/10 dark:border-white/15 px-2 py-0.5">{p.status}</span>
                  </div>
                  <div className="text-xs text-gray-500 dark:text-white/50">
                    {p.approved.length}/{data.threshold} approvals
                    {p.approved.length > 0 && ` · ${p.approved.map((a) => shortKey(a)).join(", ")}`}
                    {p.stale && " · stale"}
                  </div>
                  {canAct ? (
                    <div className="flex gap-2">
                      <button
                        className={btnSecondary}
                        disabled={
                          !member ||
                          !hasPerm(member.mask, PERM_VOTE) ||
                          approvedByMe ||
                          p.status !== "Active" ||
                          busy !== null
                        }
                        onClick={() => void act(p, "approve")}
                      >
                        {busy === `approve-${p.index}` ? "Approving…" : approvedByMe ? "Approved by you" : "Approve"}
                      </button>
                      <button
                        className={btnPrimary}
                        disabled={
                          !member || !hasPerm(member.mask, PERM_EXECUTE) || p.status !== "Approved" || busy !== null
                        }
                        onClick={() => void act(p, "execute")}
                      >
                        {busy === `execute-${p.index}` ? "Executing…" : "Execute"}
                      </button>
                    </div>
                  ) : (
                    <a
                      className="text-xs underline text-gray-500 dark:text-white/50"
                      href={`https://app.squads.so/squads/${data.multisig}/transactions`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Read-only here · open in Squads
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </main>
      <style jsx global>{`
        .claim-wallet-btn .wallet-adapter-button {
          height: 40px;
          border-radius: 9999px;
          font-size: 14px;
          background: #000;
          padding: 0 14px;
        }
        .dark .claim-wallet-btn .wallet-adapter-button {
          background: #fff;
          color: #000;
        }
      `}</style>
    </div>
  );
}

export default function ClaimFeesPage() {
  const endpoint = useMemo(() => "https://solana.publicnode.com", []);
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>
          <ClaimApp />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
