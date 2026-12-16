"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useWallet as useAdapterWallet } from "@solana/wallet-adapter-react";
import type { VersionedTransaction } from "@solana/web3.js";
import { useWallet as useSolnewWallet } from "@/lib/wallet-context";
import { ensureDocumentFocusForPasskey, getPasskeyKeypair } from "@/lib/passkey-wallet";

/**
 * One signer for the terminal: the sol.new passkey (Face ID) wallet or a
 * wallet-adapter wallet (Phantom, Solflare, Backpack). Either way the /build
 * transaction is signed as returned: VersionedTransaction.sign only adds this
 * wallet's signature and never touches the message.
 */
export type TerminalWallet = {
  kind: "passkey" | "adapter";
  address: string;
  label: string;
  sign: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
};

type Ctx = {
  active: TerminalWallet | null;
  /** sol.new passkey wallet address when one is unlocked on this device. */
  passkeyAddress: string | null;
  choosePasskey: () => Promise<string | null>;
  chooseAdapter: () => void;
  disconnect: () => Promise<void>;
};

const TerminalWalletCtx = createContext<Ctx>({
  active: null,
  passkeyAddress: null,
  choosePasskey: async () => null,
  chooseAdapter: () => {},
  disconnect: async () => {},
});
export const useTerminalWallet = () => useContext(TerminalWalletCtx);

export function TerminalWalletProvider({ children }: { children: React.ReactNode }) {
  const adapter = useAdapterWallet();
  const solnew = useSolnewWallet();
  // null = automatic (adapter if connected, else the unlocked passkey wallet); "none" = user disconnected here.
  const [choice, setChoice] = useState<"passkey" | "adapter" | "none" | null>(null);

  const passkeyAddress = solnew.walletKind === "passkey" && solnew.publicKey ? solnew.publicKey : null;
  const adapterAddress = adapter.connected && adapter.publicKey ? adapter.publicKey.toBase58() : null;
  const adapterSign = adapter.signTransaction;
  const adapterName = adapter.wallet?.adapter.name || "Wallet";

  const passkeyWallet = useMemo<TerminalWallet | null>(() => {
    if (!passkeyAddress) return null;
    return {
      kind: "passkey",
      address: passkeyAddress,
      label: "Passkey wallet",
      // Same signing path as /swap's Ultra flow: Face ID derives the keypair for
      // the connected wallet, then tx.sign([keypair]) on the transaction as built.
      sign: async (tx) => {
        ensureDocumentFocusForPasskey();
        const { keypair, address } = await getPasskeyKeypair(passkeyAddress);
        try {
          if (address !== passkeyAddress)
            throw new Error("That passkey is for " + address.slice(0, 4) + "…" + address.slice(-4) + ", not the connected wallet. Pick the matching passkey.");
          tx.sign([keypair]);
          return tx;
        } finally {
          keypair.secretKey.fill(0);
        }
      },
    };
  }, [passkeyAddress]);

  const adapterWallet = useMemo<TerminalWallet | null>(() => {
    if (!adapterAddress) return null;
    return {
      kind: "adapter",
      address: adapterAddress,
      label: adapterName,
      sign: async (tx) => {
        if (!adapterSign) throw new Error("This wallet can't sign transactions here. Try Phantom, Solflare or Backpack.");
        return adapterSign(tx);
      },
    };
  }, [adapterAddress, adapterName, adapterSign]);

  const active =
    choice === "none"
      ? null
      : choice === "passkey"
        ? passkeyWallet ?? adapterWallet
        : choice === "adapter"
          ? adapterWallet ?? passkeyWallet
          : adapterWallet ?? passkeyWallet;

  const { connect: solnewConnect } = solnew;
  const choosePasskey = useCallback(async () => {
    setChoice("passkey");
    if (passkeyAddress) return passkeyAddress;
    ensureDocumentFocusForPasskey();
    return solnewConnect(); // unlock an existing passkey only; never creates one
  }, [passkeyAddress, solnewConnect]);

  const chooseAdapter = useCallback(() => setChoice("adapter"), []);
  const { disconnect: adapterDisconnect } = adapter;
  const disconnect = useCallback(async () => {
    if (active?.kind === "adapter") await adapterDisconnect().catch(() => {});
    // Leave the site-wide sol.new wallet signed in; just stop using it here.
    setChoice("none");
  }, [active?.kind, adapterDisconnect]);

  const value = useMemo<Ctx>(
    () => ({ active, passkeyAddress, choosePasskey, chooseAdapter, disconnect }),
    [active, passkeyAddress, choosePasskey, chooseAdapter, disconnect],
  );
  return <TerminalWalletCtx.Provider value={value}>{children}</TerminalWalletCtx.Provider>;
}
