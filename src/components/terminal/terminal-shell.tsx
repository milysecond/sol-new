"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { WalletProvider as AdapterWalletProvider, useWallet as useAdapterWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { Fingerprint, LogOut, Wallet, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { TerminalWalletProvider, useTerminalWallet } from "@/components/terminal/terminal-wallet";
import { Navbar } from "@/components/navbar";
import { terminal, safeAccent, shortAddr, TERMINAL_FALLBACK_ACCENT, type TerminalConfig } from "@/lib/vibed-terminal";

type Brand = { config: TerminalConfig | null; name: string; logo: string | null; accent: string; loading: boolean };
const BrandCtx = createContext<Brand>({ config: null, name: "sol.new", logo: null, accent: TERMINAL_FALLBACK_ACCENT, loading: true });
export const useBrand = () => useContext(BrandCtx);

const WalletSheetCtx = createContext<{ open: () => void }>({ open: () => {} });
export const useWalletSheet = () => useContext(WalletSheetCtx);

let configCache: TerminalConfig | null = null;

function BrandProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<TerminalConfig | null>(configCache);
  const [loading, setLoading] = useState(!configCache);
  useEffect(() => {
    if (configCache) return;
    const ac = new AbortController();
    terminal
      .config(ac.signal)
      .then((c) => {
        configCache = c;
        setConfig(c);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    return () => ac.abort();
  }, []);
  const value = useMemo<Brand>(() => {
    const logo = config?.logo_url && /^https:\/\//.test(config.logo_url) ? config.logo_url : null;
    return { config, name: config?.name || "sol.new", logo, accent: safeAccent(config?.accent_color), loading };
  }, [config, loading]);
  return <BrandCtx.Provider value={value}>{children}</BrandCtx.Provider>;
}

/** The three wallets the terminal offers, with mobile in-app browser links. */
const WALLETS: { name: string; install: string; browse: (url: string, ref: string) => string; color: string }[] = [
  {
    name: "Phantom",
    install: "https://phantom.com/download",
    browse: (u, r) => "https://phantom.app/ul/browse/" + encodeURIComponent(u) + "?ref=" + encodeURIComponent(r),
    color: "#ab9ff2",
  },
  {
    name: "Solflare",
    install: "https://solflare.com/download",
    browse: (u, r) => "https://solflare.com/ul/v1/browse/" + encodeURIComponent(u) + "?ref=" + encodeURIComponent(r),
    color: "#fc7227",
  },
  {
    name: "Backpack",
    install: "https://backpack.app/downloads",
    browse: (u, r) => "https://backpack.app/ul/v1/browse/" + encodeURIComponent(u) + "?ref=" + encodeURIComponent(r),
    color: "#e33e3f",
  },
];

function isMobile() {
  return typeof navigator !== "undefined" && /iphone|ipad|ipod|android/i.test(navigator.userAgent);
}

function WalletSheet({ onClose }: { onClose: () => void }) {
  const { wallets, select, connect, wallet, connected, connecting } = useAdapterWallet();
  const { choosePasskey, chooseAdapter, passkeyAddress } = useTerminalWallet();
  const { accent } = useBrand();
  const [err, setErr] = useState<string | null>(null);
  const [noPasskey, setNoPasskey] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [pickedAdapter, setPickedAdapter] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    if (pickedAdapter && connected) onClose();
  }, [pickedAdapter, connected, onClose]);

  useEffect(() => {
    if (!pending.current || !wallet || connected || connecting) return;
    pending.current = false;
    connect().catch((e: Error) => setErr(e?.message || "Wallet didn't connect. Try again."));
  }, [wallet, connected, connecting, connect]);

  const pickPasskey = async () => {
    setErr(null);
    setNoPasskey(false);
    setPasskeyBusy(true);
    try {
      const addr = await choosePasskey();
      if (addr) onClose();
      else setNoPasskey(true);
    } catch (e) {
      setErr((e as Error)?.message || "Face ID didn't finish. Try again.");
    } finally {
      setPasskeyBusy(false);
    }
  };

  const pick = (name: string) => {
    setErr(null);
    const found = wallets.find((w) => w.adapter.name.toLowerCase() === name.toLowerCase());
    const ready = found && (found.readyState === WalletReadyState.Installed || found.readyState === WalletReadyState.Loadable);
    const spec = WALLETS.find((w) => w.name === name)!;
    if (!ready) {
      if (isMobile()) window.location.assign(spec.browse(window.location.href, window.location.origin));
      else window.open(spec.install, "_blank", "noopener,noreferrer");
      return;
    }
    chooseAdapter();
    setPickedAdapter(true);
    if (connected && wallet?.adapter.name === found.adapter.name) return onClose();
    pending.current = true;
    select(found.adapter.name as WalletName);
    if (wallet?.adapter.name === found.adapter.name) {
      pending.current = false;
      connect().catch((e: Error) => setErr(e?.message || "Wallet didn't connect. Try again."));
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Connect a wallet"
    >
      <motion.div
        initial={{ y: 48, opacity: 0, scale: 0.98 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: 32, opacity: 0, scale: 0.98, transition: { duration: 0.14, ease: "easeIn" } }}
        transition={{ type: "spring", stiffness: 480, damping: 38, mass: 0.8 }}
        className="w-full max-w-md rounded-t-3xl border border-white/10 bg-[#111114] p-5 pb-8 text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">Connect a wallet</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.06] hover:bg-white/[0.12]">
            <X size={18} />
          </button>
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={passkeyBusy}
            onClick={pickPasskey}
            className="flex min-h-[56px] items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 text-left font-semibold hover:bg-white/[0.08] active:scale-[0.99] disabled:opacity-50"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg text-white" style={{ background: accent }}>
              <Fingerprint size={18} />
            </span>
            <span className="flex-1">
              Passkey wallet
              <span className="block text-xs font-medium text-white/50">Your sol.new wallet · Face ID</span>
            </span>
            <span className="text-xs font-medium text-white/50">{passkeyBusy ? "Waiting…" : passkeyAddress ? shortAddr(passkeyAddress) : "Face ID"}</span>
          </button>
          <AnimatePresence initial={false}>
          {noPasskey && (
            <motion.div
              key="no-passkey"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="overflow-hidden"
            >
            <div className="rounded-2xl bg-white/[0.05] p-3 text-sm text-white/75">
              No sol.new passkey wallet on this device yet.
              <button
                type="button"
                onClick={() => window.location.assign("/onboard")}
                className="mt-2 flex min-h-[44px] w-full items-center justify-center rounded-full font-bold text-white"
                style={{ background: accent }}
              >
                Create a passkey wallet
              </button>
            </div>
            </motion.div>
          )}
          </AnimatePresence>
          {WALLETS.map((w) => {
            const found = wallets.find((x) => x.adapter.name.toLowerCase() === w.name.toLowerCase());
            const installed = found?.readyState === WalletReadyState.Installed || found?.readyState === WalletReadyState.Loadable;
            return (
              <button
                key={w.name}
                type="button"
                disabled={connecting}
                onClick={() => pick(w.name)}
                className="flex min-h-[56px] items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 text-left font-semibold hover:bg-white/[0.08] active:scale-[0.99] disabled:opacity-50"
              >
                {found?.adapter.icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={found.adapter.icon} alt="" className="h-8 w-8 rounded-lg" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-black text-black" style={{ background: w.color }}>
                    {w.name[0]}
                  </span>
                )}
                <span className="flex-1">{w.name}</span>
                <span className="text-xs font-medium text-white/50">{installed ? "Detected" : isMobile() ? "Open app" : "Install"}</span>
              </button>
            );
          })}
        </div>
        <AnimatePresence initial={false}>
          {err && (
            <motion.p
              key="sheet-err"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-300"
            >
              {err}
            </motion.p>
          )}
        </AnimatePresence>
        <p className="mt-4 text-xs text-white/45">
          Your wallet signs every trade. Buys pay USDC, sells pay out USDC, and you need a little SOL for the network fee.
        </p>
        {connecting && <p className="mt-2 text-sm" style={{ color: accent }}>Connecting…</p>}
      </motion.div>
    </motion.div>
  );
}

export function ConnectButton({ className = "" }: { className?: string }) {
  const { active, disconnect } = useTerminalWallet();
  const { open } = useWalletSheet();
  const { accent } = useBrand();
  if (active)
    return (
      <button
        type="button"
        onClick={() => void disconnect()}
        title={"Disconnect " + active.label}
        aria-label={"Disconnect " + active.label}
        className={"inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-4 text-sm font-semibold text-white hover:bg-white/[0.12] " + className}
      >
        {active.kind === "passkey" ? <Fingerprint size={15} /> : <Wallet size={15} />}
        <span className="font-mono">{shortAddr(active.address)}</span>
        <LogOut size={15} />
      </button>
    );
  return (
    <button
      type="button"
      onClick={open}
      className={"inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-bold text-white active:scale-[0.98] " + className}
      style={{ background: accent }}
    >
      <Wallet size={16} /> Connect wallet
    </button>
  );
}

function TerminalHeader() {
  const { name, logo, accent, loading } = useBrand();
  return (
    <div className="flex items-center gap-3 py-3">
      {loading ? (
        <span className="h-9 w-9 animate-pulse rounded-xl bg-white/10" />
      ) : logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="h-9 w-9 rounded-xl object-cover" />
      ) : (
        <span className="flex h-9 w-9 items-center justify-center rounded-xl text-base font-black text-white" style={{ background: accent }}>
          {name.replace(/^[^a-z0-9]*/i, "")[0]?.toUpperCase() || "S"}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-lg font-extrabold leading-tight">{loading ? "Terminal" : name}</div>
        <div className="text-xs text-white/50">Trade Solana tokens with USDC</div>
      </div>
      <ConnectButton />
    </div>
  );
}

/** Dark, branded frame for /trade pages: brand from /config + Phantom/Solflare/Backpack. */
export function TerminalShell({ children }: { children: React.ReactNode }) {
  const [sheet, setSheet] = useState(false);
  const open = useCallback(() => setSheet(true), []);
  const close = useCallback(() => setSheet(false), []);
  const sheetValue = useMemo(() => ({ open }), [open]);
  return (
    <AdapterWalletProvider wallets={[]} autoConnect>
      <TerminalWalletProvider>
      <BrandProvider>
        <WalletSheetCtx.Provider value={sheetValue}>
          <div className="trade-terminal min-h-screen bg-white text-gray-900 dark:bg-[#0a0a0c] dark:text-white">
            <Navbar />
            <main className="mx-auto w-full max-w-6xl px-4 pb-24">
              <TerminalHeader />
              {children}
            </main>
            <AnimatePresence>{sheet && <WalletSheet key="wallet-sheet" onClose={close} />}</AnimatePresence>
          </div>
        </WalletSheetCtx.Provider>
      </BrandProvider>
      </TerminalWalletProvider>
    </AdapterWalletProvider>
  );
}
