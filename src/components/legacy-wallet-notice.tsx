"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@/lib/wallet-context";
import { useNetwork } from "@/lib/network";
import { ensureDocumentFocusForPasskey, getPasskeyKeypair } from "@/lib/passkey-wallet";
import { sweepLegacyWallet } from "@/lib/legacy-sweep";

const SWEPT_KEY = (pk: string) => `sol.new.legacySwept.${pk}`;

function short(pk: string) {
  return `${pk.slice(0, 4)}…${pk.slice(-4)}`;
}

/**
 * Audit P2-H6 (was H1/C1): rawid-legacy wallets have a weak key derived from
 * the passkey credential id. They can no longer sign anything except this
 * Upgrade & Sweep flow, which moves every token + SOL into a PRF passkey wallet.
 */
export function LegacyWalletNotice() {
  const { publicKey, wallets, connect, loading } = useWallet();
  const { rpc } = useNetwork();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [swept, setSwept] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const m: Record<string, boolean> = {};
    for (const w of wallets) {
      try {
        if (localStorage.getItem(SWEPT_KEY(w.pubkey))) m[w.pubkey] = true;
      } catch {
        /* ignore */
      }
    }
    setSwept(m);
  }, [wallets]);

  const legacy = wallets.filter(
    (w) => (w.isLegacyInsecure || w.derivation === "rawid-legacy") && !swept[w.pubkey],
  );
  if (!legacy.length) return null;
  const activeLegacy = legacy.find((w) => w.pubkey === publicKey);
  const target = wallets.find(
    (w) => w.derivation === "prf-v1" && !w.isLegacyInsecure && w.pubkey !== activeLegacy?.pubkey,
  );
  const source = activeLegacy ?? (publicKey && target?.pubkey === publicKey ? legacy[0] : undefined);
  if (!source) return null;
  const dest = publicKey && publicKey !== source.pubkey ? publicKey : target?.pubkey;

  const sweep = async () => {
    if (!dest) return;
    setBusy(true);
    setMsg("Unlock your OLD passkey to move funds…");
    try {
      ensureDocumentFocusForPasskey();
      const { keypair } = await getPasskeyKeypair(source.pubkey, { allowLegacy: true });
      try {
        const sigs = await sweepLegacyWallet({ legacyKeypair: keypair, to: dest, rpc, onProgress: setMsg });
        localStorage.setItem(SWEPT_KEY(source.pubkey), String(Date.now()));
        setSwept((s) => ({ ...s, [source.pubkey]: true }));
        setMsg(`Done — ${sigs.length} transfer${sigs.length === 1 ? "" : "s"} sent to ${short(dest)}.`);
      } finally {
        keypair.secretKey.fill(0);
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Sweep failed — try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="alert"
      className="mx-auto my-2 w-full max-w-xl rounded-xl border-2 border-red-500/60 bg-red-500/10 px-4 py-3 text-sm text-red-900 dark:text-red-200"
    >
      <p className="font-bold">⚠️ Upgrade &amp; Sweep to PRF Passkey — urgent</p>
      <p className="mt-1">
        Wallet {short(source.pubkey)} uses an old, insecure passkey setup. It can&apos;t send or sign
        anything until you move your funds to a new secure wallet.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {dest ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void sweep()}
            className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Sweeping…" : `Sweep everything to ${short(dest)}`}
          </button>
        ) : (
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => void connect({ createNew: true })}
            className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
          >
            Step 1: Create new secure wallet
          </button>
        )}
      </div>
      {msg && <p className="mt-2 text-xs">{msg}</p>}
    </div>
  );
}
