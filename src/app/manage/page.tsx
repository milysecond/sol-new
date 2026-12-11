"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Plus, Settings2 } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { AnimatedIcon } from "@/components/animated-icon";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { parseAddress } from "@/lib/manage-token/token";

type Row = { name: string; symbol: string; image_url: string | null; mint_address: string };

const input =
  "w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-[16px] sm:text-sm font-mono text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-white/30 placeholder:font-sans focus:outline-none focus:border-orange-400/60 focus:ring-1 focus:ring-orange-400/30 transition";

export default function ManagePickerPage() {
  const router = useRouter();
  const { publicKey, connect, loading: walletLoading } = useWallet();
  const [mint, setMint] = useState("");
  const [list, setList] = useState<{ wallet: string; rows: Row[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Legacy links: /manage?mint=<address> opens that token's editor.
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("mint")?.trim();
    if (m && parseAddress(m)) router.replace(`/manage/${m}`);
  }, [router]);

  useEffect(() => {
    if (!publicKey) return;
    let live = true;
    fetch(`/api/token?wallet=${encodeURIComponent(publicKey)}`)
      .then((r) => r.json() as Promise<{ tokens?: (Row & { network?: string })[] }>)
      .then((j) => {
        if (!live) return;
        const seen = new Set<string>();
        setList({
          wallet: publicKey,
          rows: (j.tokens || []).filter((t) => {
            if (!t.mint_address || t.network === "devnet" || seen.has(t.mint_address) || !parseAddress(t.mint_address)) return false;
            seen.add(t.mint_address);
            return true;
          }),
        });
      })
      .catch(() => {
        if (live) setList({ wallet: publicKey, rows: [] });
      });
    return () => {
      live = false;
    };
  }, [publicKey]);

  const rows = list && list.wallet === publicKey ? list.rows : null;

  const go = () => {
    const k = parseAddress(mint);
    if (!k) {
      setError("That doesn't look like a token address");
      return;
    }
    router.push(`/manage/${k.toBase58()}`);
  };

  return (
    <div className="min-h-dvh bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-4 sm:pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:pb-12">
        <PageTransition>
          <div className="space-y-5">
            <div className="text-center space-y-1">
              <AnimatedIcon icon={Settings2} size={26} className="text-orange-500" />
              <h1 className="text-2xl font-bold tracking-tight">Manage a token</h1>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-white/50">Edit details, mint more, or lock it down. Free: sol.new pays.</p>
            </div>

            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                go();
              }}
            >
              <input
                className={input}
                placeholder="Paste token mint address"
                value={mint}
                onChange={(e) => {
                  setMint(e.target.value.trim());
                  setError(null);
                }}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-testid="manage-mint-input"
              />
              <button type="submit" disabled={!mint} className="shrink-0 rounded-xl bg-orange-500 disabled:opacity-40 text-white font-semibold px-4 min-h-[48px]">
                Open
              </button>
            </form>
            {error && <p className="text-xs text-red-500">{error}</p>}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-500 dark:text-white/50">Your tokens</p>
              {!publicKey ? (
                <button
                  type="button"
                  onClick={() => void connect()}
                  disabled={walletLoading}
                  className="w-full rounded-2xl border border-black/10 dark:border-white/15 font-semibold min-h-[48px] text-sm"
                >
                  {walletLoading ? "Connecting…" : "Connect wallet to see your tokens"}
                </button>
              ) : rows === null ? (
                <div className="flex justify-center py-6">
                  <Spinner size={18} className="w-5 h-5" />
                </div>
              ) : rows.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-white/50 py-2">No tokens made with sol.new yet. Paste any mint address above.</p>
              ) : (
                <ul className="space-y-2" data-testid="manage-token-list">
                  {rows.map((t) => (
                    <li key={t.mint_address}>
                      <Link
                        href={`/manage/${t.mint_address}`}
                        className="flex items-center gap-3 rounded-2xl border border-black/10 dark:border-white/10 px-3 py-2.5 hover:border-orange-400/50"
                      >
                        {t.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={t.image_url} alt="" className="h-10 w-10 rounded-full object-cover bg-black/5" />
                        ) : (
                          <div className="h-10 w-10 rounded-full bg-orange-500/15" />
                        )}
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold truncate">{t.name}</span>
                          <span className="block text-xs text-gray-500 dark:text-white/45 font-mono truncate">
                            ${t.symbol} · {t.mint_address.slice(0, 4)}…{t.mint_address.slice(-4)}
                          </span>
                        </span>
                        <ChevronRight size={16} className="text-gray-400" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <Link href="/create" className="flex items-center justify-center gap-1.5 text-sm text-gray-500 dark:text-white/50 underline-offset-2 hover:underline">
              <Plus size={14} /> Create a new token
            </Link>
          </div>
        </PageTransition>
      </main>
    </div>
  );
}
