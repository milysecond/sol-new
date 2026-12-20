"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Check, Clock, Coins, Copy, Gift, ShieldCheck, Users, Zap } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Spinner } from "@/components/spinner";
import { useWallet } from "@/lib/wallet-context";
import { FairDepositBalance } from "@/components/fair-deposit-balance";
import { useNetwork } from "@/lib/network";
import { friendlyError } from "@/lib/friendly-errors";
import { formatSolUsd, useSolPrice } from "@/lib/sol-price";
import {
  fairClearingPrice,
  formatPriceExact,
  formatPriceHuman,
  formatQuoteTotal,
  formatUsdPrice,
  formatUsdTotal,
  quoteToUsd,
} from "@/lib/fair-price";
import { formatClaimWindowLabel } from "@/lib/fair-launch";
import {
  fairBuyerClaimEligibility,
  fairCreatorClaimEligibility,
  fairWithdrawEligibility,
} from "@/lib/fair-claim-eligibility";
import { FairActionCostLine, useHasBaseTokenAccount } from "@/components/fair-action-cost";
import { FairTradeCard, FairTradeHeaderLink } from "@/components/fair-trade-link";
import { fairPoolTradable } from "@/lib/fair-trade-link";
import {
  canGraduateFairPool,
  canTriggerFairSettlement,
  fairGraduationBlockReason,
  fairSettlementBlockReason,
} from "@/lib/fair-settlement-tx";
import { RAYDIUM_GRADUATION_MIN_BALANCE_SOL } from "@/lib/fair-action-costs";
import {
  fairQuoteInfoForMint,
  formatQuoteAmount,
  quoteAmountToRaw,
  type FairQuoteSymbol,
} from "@/lib/fair-launch";

interface FairPoolState {
  ok: boolean;
  network?: "mainnet" | "devnet";
  isFairLaunch?: boolean;
  token?: {
    name: string | null;
    symbol: string | null;
    description: string | null;
    imageUrl: string | null;
  };
  launchAccount?: string;
  genesisAccount?: string;
  launchPoolBucket?: string;
  unlockedBucket?: string;
  creatorBucket?: string;
  creatorRecipient?: string | null;
  creatorTokenAllocation?: string | null;
  creatorClaimed?: boolean;
  creatorClaimStartTs?: number;
  creatorClaimEndTs?: number;
  graduationDex?: "meteora" | "raydium" | null;
  graduated?: boolean;
  meteoraLpBucket?: string;
  meteoraTokenAllocation?: string;
  meteoraGraduated?: boolean;
  meteoraPool?: string | null;
  meteoraBucketClaimed?: boolean;
  meteoraGraduationBlockedReason?: string | null;
  raydiumBucket?: string;
  raydiumTokenAllocation?: string;
  raydiumGraduated?: boolean;
  raydiumPoolState?: string | null;
  raydiumHasCreatorFee?: boolean;
  settlementTriggered?: boolean;
  raydiumGraduationBlockedReason?: string | null;
  phase: string;
  finalized: boolean;
  totalSupply: string;
  quoteTokenDepositTotal?: string;
  depositCount?: number;
  tokenAllocation?: string;
  minimumDepositLamports?: string | null;
  depositLimitLamports?: string | null;
  depositStartTs?: number;
  depositEndTs?: number;
  claimStartTs?: number;
  claimEndTs?: number;
  userDepositLamports?: string | null;
  userClaimed?: boolean;
  quoteMint?: string;
  quoteSymbol?: FairQuoteSymbol;
  quoteDecimals?: number;
  error?: string;
}

function useCountdown(targetTs: number | undefined) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!targetTs) return;
    const tick = () => setSecs(Math.max(0, targetTs - Math.floor(Date.now() / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [targetTs]);
  return secs;
}

function fmtCountdown(secs: number) {
  if (secs <= 0) return "0s";
  const d = Math.floor(secs / 86400);
  if (d > 0) {
    const h = Math.floor((secs % 86400) / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  }
  // Under a day (incl. the 69-min deposit window): show total minutes.
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  if (m <= 0) return `${s}s`;
  return `${m}m ${s}s`;
}

function fmtCompact(n: number) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(2) + "B";
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "K";
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function fmtPct(pct: number) {
  return (Number.isInteger(pct) ? pct.toString() : pct.toFixed(1).replace(/\.0$/, "")) + "%";
}

const PHASE_BADGE: Record<string, { label: string; color: string }> = {
  upcoming: { label: "Upcoming", color: "bg-blue-500/20 text-blue-600 dark:text-blue-400 border-blue-400/30" },
  depositing: { label: "Deposits Open", color: "bg-green-500/20 text-green-600 dark:text-green-400 border-green-400/30" },
  transitioning: { label: "Finalizing", color: "bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border-yellow-400/30" },
  claiming: { label: "Claim Open", color: "bg-orange-500/20 text-orange-600 dark:text-orange-400 border-orange-400/30" },
  ended: { label: "Ended", color: "bg-black/10 dark:bg-white/10 text-gray-500 dark:text-white/50 border-black/10 dark:border-white/10" },
  unknown: { label: "Unknown", color: "bg-black/10 dark:bg-white/10 text-gray-500 dark:text-white/50 border-black/10 dark:border-white/10" },
};

export default function FairPoolPage() {
  const { mint } = useParams<{ mint: string }>();
  const { publicKey, walletKind, connect, connectExternal, balance, usdcBalance, refreshBalance } = useWallet();
  const { rpc, network, toggle } = useNetwork();

  const [state, setState] = useState<FairPoolState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [depositSol, setDepositSol] = useState("0.1");
  const solUsdPrice = useSolPrice();
  const [withdrawSol, setWithdrawSol] = useState("");
  const [busyAction, setBusyAction] = useState<null | "deposit" | "withdraw" | "claim" | "trigger" | "graduate" | "claimCreator">(null);
  const [txMsg, setTxMsg] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const claimEligRef = useRef(false);
  const creatorEligRef = useRef(false);
  // Wallet the current `state` was fetched for (undefined = never loaded) so we never
  // evaluate claim eligibility against another wallet's (or no-wallet) deposit record.
  const [stateWallet, setStateWallet] = useState<string | null | undefined>(undefined);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ network });
      if (publicKey) qs.set("wallet", publicKey);
      const res = await fetch("/api/fair/state/" + mint + "?" + qs.toString(), { cache: "no-store" });
      const data = (await res.json()) as FairPoolState;
      if (!res.ok) throw new Error(data.error || "Not found");
      setState(data);
      setStateWallet(publicKey ?? null);
      setNowSecs(Math.floor(Date.now() / 1000));
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load Fair pool");
    } finally {
      setLoading(false);
    }
  }, [mint, network, publicKey]);

  useEffect(() => {
    load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const countdownTarget =
    state?.phase === "upcoming"
      ? state.depositStartTs
      : state?.phase === "depositing"
        ? state.depositEndTs
        : state?.phase === "transitioning"
          ? state.claimStartTs
          : state?.phase === "claiming"
            ? state.claimEndTs
            : undefined;
  const countdown = useCountdown(countdownTarget);

  const getUmi = async () => {
    const { createUmiWithKeypair, createUmiWithExternalWallet } = await import("@/lib/umi-passkey");
    if (walletKind === "external" && publicKey) {
      return createUmiWithExternalWallet(rpc, publicKey);
    }
    const { getPasskeyKeypair } = await import("@/lib/passkey-wallet");
    const { keypair } = await getPasskeyKeypair();
    return createUmiWithKeypair(rpc, keypair);
  };

  const launchAccountAddr = state?.launchAccount || state?.genesisAccount;

  const quoteInfo = fairQuoteInfoForMint(state?.quoteMint);
  const quoteSym: FairQuoteSymbol = state?.quoteSymbol ?? quoteInfo.symbol;
  const quoteDecimals = state?.quoteDecimals ?? quoteInfo.decimals;
  const quoteDivisor = 10 ** quoteDecimals;
  const fmtQ = (n: number) => formatQuoteAmount(n, quoteSym);
  const depositPresets = quoteSym === "USDC" ? ["5", "10", "25", "100"] : ["0.1", "0.5", "1", "5"];
  const quoteBalance = !publicKey ? null : quoteSym === "USDC" ? usdcBalance : balance;
  const hasBaseAta = useHasBaseTokenAccount(rpc, publicKey, mint, txMsg);

  // Default deposit input is "0.1"; on USDC pools that reads as $0.10, so switch to $10 once.
  const depositTouched = useRef(false);
  useEffect(() => {
    if (state && quoteSym === "USDC" && !depositTouched.current) {
      depositTouched.current = true;
      setDepositSol((v) => (v === "0.1" ? "10" : v));
    }
  }, [state, quoteSym]);

  const doDeposit = async () => {
    if (!state?.launchPoolBucket || !launchAccountAddr) return;
    const solAmt = parseFloat(depositSol);
    if (isNaN(solAmt) || solAmt <= 0) return;
    const rawAmt = quoteAmountToRaw(depositSol.trim(), quoteDecimals);
    if (rawAmt === null) {
      setTxError("Enter a valid " + quoteSym + " amount (up to " + quoteDecimals + " decimals).");
      return;
    }
    setBusyAction("deposit");
    setTxError(null);
    setTxMsg(null);
    try {
      const umi = await getUmi();
      const { buildFairDepositTx } = await import("@/lib/fair-pool-user-tx");

      // SOL pools: wrap -> deposit -> unwrap in one tx.
      await buildFairDepositTx(umi, {
        genesisAccount: launchAccountAddr,
        bucket: state.launchPoolBucket,
        baseMint: mint,
        amountLamports: rawAmt,
        quoteMint: state.quoteMint ?? null,
      }).sendAndConfirm(umi);

      setTxMsg("Deposited " + solAmt + " " + quoteSym + " into the Fair pool.");
      await Promise.all([load(), refreshBalance()]);
    } catch (e: unknown) {
      setTxError(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  };

  const doWithdraw = async () => {
    if (!state?.launchPoolBucket || !launchAccountAddr) return;
    if (!state?.userDepositLamports || BigInt(state.userDepositLamports) <= BigInt(0)) return;
    if (stateWallet !== (publicKey ?? null)) return;
    const solAmt = parseFloat(withdrawSol);
    if (isNaN(solAmt) || solAmt <= 0) return;
    const rawAmt = quoteAmountToRaw(withdrawSol.trim(), quoteDecimals);
    if (rawAmt === null) {
      setTxError("Enter a valid " + quoteSym + " amount (up to " + quoteDecimals + " decimals).");
      return;
    }
    setBusyAction("withdraw");
    setTxError(null);
    setTxMsg(null);
    try {
      const umi = await getUmi();
      const { buildFairWithdrawTx } = await import("@/lib/fair-pool-user-tx");

      // SOL pools: withdrawals arrive as wrapped SOL; close the WSOL ATA to return native SOL.
      await buildFairWithdrawTx(umi, {
        genesisAccount: launchAccountAddr,
        bucket: state.launchPoolBucket,
        baseMint: mint,
        amountLamports: rawAmt,
        quoteMint: state.quoteMint ?? null,
      }).sendAndConfirm(umi);

      setTxMsg("Withdrew " + solAmt + " " + quoteSym + " from the pool.");
      setWithdrawSol("");
      await Promise.all([load(), refreshBalance()]);
    } catch (e: unknown) {
      setTxError(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  };

  const doClaim = async () => {
    if (!claimEligRef.current) return;
    if (!state?.launchPoolBucket || !launchAccountAddr) return;
    setBusyAction("claim");
    setTxError(null);
    setTxMsg(null);
    try {
      const umi = await getUmi();
      const { claimLaunchPoolV2 } = await import("@metaplex-foundation/genesis");
      const { publicKey: umiPk } = await import("@metaplex-foundation/umi");

      await claimLaunchPoolV2(umi, {
        quoteMint: state.quoteMint ? umiPk(state.quoteMint) : undefined,
        genesisAccount: umiPk(launchAccountAddr),
        bucket: umiPk(state.launchPoolBucket),
        baseMint: umiPk(mint),
      }).sendAndConfirm(umi);

      setTxMsg("Tokens claimed to your wallet!");
      await load();
    } catch (e: unknown) {
      setTxError(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  };

  const doClaimCreator = async () => {
    if (!state?.creatorBucket || !state.creatorRecipient || !launchAccountAddr) return;
    if (!creatorEligRef.current) return;
    setBusyAction("claimCreator");
    setTxError(null);
    setTxMsg(null);
    try {
      const umi = await getUmi();
      const { claimUnlockedV2 } = await import("@metaplex-foundation/genesis");
      const { publicKey: umiPk } = await import("@metaplex-foundation/umi");

      await claimUnlockedV2(umi, {
        quoteMint: state.quoteMint ? umiPk(state.quoteMint) : undefined,
        genesisAccount: umiPk(launchAccountAddr),
        bucket: umiPk(state.creatorBucket),
        baseMint: umiPk(mint),
        recipient: umiPk(state.creatorRecipient),
      }).sendAndConfirm(umi);

      setTxMsg("Creator supply claimed!");
      await load();
    } catch (e: unknown) {
      setTxError(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  };

  const doTrigger = async () => {
    if (!state?.launchPoolBucket || !launchAccountAddr) return;
    setBusyAction("trigger");
    setTxError(null);
    setTxMsg(null);
    try {
      const umi = await getUmi();
      const blocked = fairSettlementBlockReason(state, Math.floor(Date.now() / 1000));
      if (blocked) throw new Error(blocked);
      const lpBucket = state.meteoraLpBucket ?? state.raydiumBucket;
      const lpBucketType = state.graduationDex === "meteora" ? "meteora" : "raydium";
      if (!lpBucket || !state.unlockedBucket) throw new Error("Settlement accounts unavailable");
      const { buildFairSettlementTx } = await import("@/lib/fair-settlement-tx");

      // Destination buckets must be passed as remaining-account pairs or the program rejects it (0x93).
      await (await buildFairSettlementTx(umi, {
        genesisAccount: launchAccountAddr,
        bucket: state.launchPoolBucket,
        baseMint: mint,
        quoteMint: state.quoteMint ?? null,
        lpBucket,
        lpBucketType,
        feeBucket: state.unlockedBucket,
      })).sendAndConfirm(umi);

      setTxMsg("Settlement triggered — " + quoteSym + " routed to " + (lpBucketType === "meteora" ? "Meteora" : "Raydium") + " LP & fee bucket!");
      await load();
    } catch (e: unknown) {
      setTxError(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  };

  const doGraduate = async () => {
    if (!state) return;
    if (state.graduationDex === "meteora") {
      setBusyAction("graduate");
      setTxError(null);
      setTxMsg(null);
      try {
        const blocked = fairGraduationBlockReason(state, Math.floor(Date.now() / 1000));
        if (blocked) throw new Error(blocked);
        const res = await fetch("/api/fair/graduate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mint, network }),
        });
        const data = (await res.json()) as { ok?: boolean; alreadyGraduated?: boolean; pool?: string; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Meteora graduation failed");
        }
        setTxMsg(
          data.alreadyGraduated
            ? "Meteora DAMM v2 LP is already live!"
            : "Meteora DAMM v2 LP created & permanently locked — pool is now live for trading!",
        );
        await load();
        refreshBalance();
      } catch (e: unknown) {
        setTxError(friendlyError(e));
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (!state.raydiumBucket || !launchAccountAddr) return;
    setBusyAction("graduate");
    setTxError(null);
    setTxMsg(null);
    try {
      const blocked = fairGraduationBlockReason(state);
      if (blocked) throw new Error(blocked);
      if (balance !== null && balance < RAYDIUM_GRADUATION_MIN_BALANCE_SOL) {
        throw new Error(
          "Insufficient SOL balance: creating the Raydium CPMM pool requires at least " +
            RAYDIUM_GRADUATION_MIN_BALANCE_SOL +
            " SOL (~0.17 SOL Raydium pool creation fee + rent).",
        );
      }
      const umi = await getUmi();
      const { buildFairGraduationTx } = await import("@/lib/fair-settlement-tx");

      await (await buildFairGraduationTx(umi, {
        genesisAccount: launchAccountAddr,
        raydiumBucket: state.raydiumBucket,
        baseMint: mint,
        quoteMint: state.quoteMint ?? null,
        network,
        creatorFee: Boolean(state.raydiumHasCreatorFee),
      })).sendAndConfirm(umi);

      setTxMsg("Raydium CPMM LP created — pool is now live for trading!");
      await load();
      refreshBalance();
    } catch (e: unknown) {
      setTxError(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <div className="flex-1 flex items-center justify-center">
          <Spinner size={24} />
        </div>
      </div>
    );
  }

  if (error || !state) {
    return (
      <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
        <Navbar />
        <main className="mx-auto w-full max-w-lg px-4 py-12 text-center space-y-4">
          <p className="text-red-500 text-sm">{error || "Fair launch not found on " + network}</p>
          <div className="flex items-center justify-center gap-4 text-sm">
            <button
              type="button"
              onClick={toggle}
              className="text-xs font-mono uppercase px-3 py-1.5 rounded-full border border-black/15 dark:border-white/15 cursor-pointer"
            >
              Switch to {network === "mainnet" ? "devnet" : "mainnet"}
            </button>
            <Link href="/fair" className="text-green-600 dark:text-green-400 hover:underline">
              Launch a Fair token
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const badge = PHASE_BADGE[state.phase] || PHASE_BADGE.unknown;
  const totalSol = state.quoteTokenDepositTotal ? Number(state.quoteTokenDepositTotal) / quoteDivisor : 0;
  const poolTokens = state.tokenAllocation ? Number(state.tokenAllocation) / 1e9 : 0;
  // Exact raw-unit math (quote decimals 9 for SOL / 6 for USDC, token 9 dp).
  const clearing = fairClearingPrice({
    raisedRaw: state.quoteTokenDepositTotal,
    poolAllocationRaw: state.tokenAllocation,
    quoteDecimals,
    totalSupplyRaw: state.totalSupply,
  });
  const clearingPriceUsd = quoteToUsd(clearing.price, quoteSym, solUsdPrice);
  const impliedFdvUsd = quoteToUsd(clearing.fdv, quoteSym, solUsdPrice);
  const claimWindowSecs =
    state.claimStartTs && state.claimEndTs && state.claimEndTs > state.claimStartTs
      ? state.claimEndTs - state.claimStartTs
      : null;
  const depositWindowMins =
    state.depositStartTs && state.depositEndTs && state.depositEndTs > state.depositStartTs
      ? Math.round((state.depositEndTs - state.depositStartTs) / 60)
      : null;
  const userSol = state.userDepositLamports ? Number(state.userDepositLamports) / quoteDivisor : 0;
  const userEstTokens = totalSol > 0 && userSol > 0 ? (userSol / totalSol) * poolTokens : 0;
  const minSol = state.minimumDepositLamports ? Number(state.minimumDepositLamports) / quoteDivisor : null;
  const maxSol = state.depositLimitLamports ? Number(state.depositLimitLamports) / quoteDivisor : null;
  const hasCreatorAllocation = Boolean(state.creatorBucket && state.creatorRecipient);
  const isCreator = Boolean(publicKey && state.creatorRecipient && publicKey === state.creatorRecipient);
  const totalSupplyTokens = state.totalSupply ? Number(state.totalSupply) / 1e9 : 1_000_000_000;
  const lpTokens = (state.meteoraTokenAllocation ?? state.raydiumTokenAllocation) ? Number(state.meteoraTokenAllocation ?? state.raydiumTokenAllocation) / 1e9 : 0;
  const creatorTokens = state.creatorTokenAllocation ? Number(state.creatorTokenAllocation) / 1e9 : 0;
  const buyerPct = totalSupplyTokens > 0 && poolTokens > 0 ? Math.round((poolTokens / totalSupplyTokens) * 1000) / 10 : 50;
  const lpPct = totalSupplyTokens > 0 && lpTokens > 0 ? Math.round((lpTokens / totalSupplyTokens) * 1000) / 10 : 47.5;
  const creatorPct = totalSupplyTokens > 0 && creatorTokens > 0 ? Math.round((creatorTokens / totalSupplyTokens) * 1000) / 10 : 2.5;
  const lowSolForGraduation = balance !== null && balance < RAYDIUM_GRADUATION_MIN_BALANCE_SOL;

  // Eligibility is only evaluated against state fetched for the currently connected wallet.
  const walletStateLoading = loading || stateWallet !== (publicKey ?? null);
  const claimElig = fairBuyerClaimEligibility({
    loading: walletStateLoading,
    walletConnected: Boolean(publicKey),
    phase: state.phase,
    claimStartTs: state.claimStartTs,
    claimEndTs: state.claimEndTs,
    quoteTokenDepositTotal: state.quoteTokenDepositTotal,
    depositCount: state.depositCount,
    userDepositRaw: state.userDepositLamports,
    userClaimed: state.userClaimed,
    nowSecs,
  });
  const withdrawElig = fairWithdrawEligibility({
    loading: walletStateLoading,
    walletConnected: Boolean(publicKey),
    phase: state.phase,
    userDepositRaw: state.userDepositLamports,
  });
  const creatorElig = fairCreatorClaimEligibility({
    loading: walletStateLoading,
    wallet: publicKey,
    creatorRecipient: state.creatorRecipient,
    creatorBucket: state.creatorBucket,
    creatorTokenAllocation: state.creatorTokenAllocation,
    creatorClaimed: state.creatorClaimed,
    creatorClaimStartTs: state.creatorClaimStartTs,
    creatorClaimEndTs: state.creatorClaimEndTs,
    nowSecs,
  });
  claimEligRef.current = claimElig.eligible;
  creatorEligRef.current = creatorElig.eligible;

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white flex flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-lg px-4 sm:px-6 py-6 sm:py-8 space-y-5 pb-24">
        <div className="flex items-center justify-between">
          <Link
            href="/fair"
            className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-white/50 hover:text-gray-900 dark:hover:text-white transition"
          >
            <ArrowLeft size={16} /> Fair
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggle}
              className={
                "text-[11px] font-mono uppercase px-2.5 py-1 rounded-full border transition cursor-pointer " +
                (network === "devnet"
                  ? "border-amber-400/40 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : "border-black/10 dark:border-white/10 text-gray-500 dark:text-white/50")
              }
            >
              {network}
            </button>
            <FairTradeHeaderLink mint={mint} quoteSymbol={quoteSym} network={network} graduated={fairPoolTradable(state)} />
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border border-black/10 dark:border-white/10 hover:border-green-400/50 transition cursor-pointer"
            >
              {copied ? <Check size={13} className="text-green-500" /> : <Copy size={13} />}
              {copied ? "Copied link" : "Share"}
            </button>
          </div>
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {state.token?.imageUrl ? (
              <img
                src={state.token.imageUrl}
                alt={state.token.name || "Token"}
                className="w-12 h-12 rounded-2xl object-cover shrink-0 border border-black/10 dark:border-white/10"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-green-500/15 text-green-500 flex items-center justify-center shrink-0">
                <ShieldCheck size={24} />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-bold tracking-tight truncate">
                  {state.token?.name || "Fair Launch"}
                </h1>
                {state.token?.symbol && (
                  <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/10 text-gray-600 dark:text-white/70">
                    {"$" + state.token.symbol}
                  </span>
                )}
              </div>
              <p className="text-xs font-mono text-gray-400 dark:text-white/40 truncate mt-0.5">{mint}</p>
            </div>
          </div>
          <span className={"text-xs font-semibold px-2.5 py-1 rounded-full border shrink-0 " + badge.color}>
            {badge.label}
          </span>
        </div>

        {state.token?.description && (
          <p className="text-sm text-gray-600 dark:text-white/60 leading-relaxed">{state.token.description}</p>
        )}

        {/* Stats grid */}
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4">
            <p className="text-xs text-gray-500 dark:text-white/40 flex items-center gap-1">
              <Coins size={12} /> Total {quoteSym} Raised
            </p>
            <p className="text-xl font-bold font-mono mt-1">{fmtQ(totalSol)} {quoteSym}</p>
            <p className="text-[11px] font-mono text-gray-400 dark:text-white/40 mt-0.5">
              {quoteSym === "USDC"
                ? "≈ $" + totalSol.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : formatSolUsd(totalSol, solUsdPrice)}
            </p>
            {typeof state.depositCount === "number" && (
              <p className="text-[11px] text-gray-400 dark:text-white/40 mt-0.5">
                {state.depositCount} {state.depositCount === 1 ? "deposit" : "deposits"}
              </p>
            )}
          </div>

          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4">
            <p className="text-xs text-gray-500 dark:text-white/40 flex items-center gap-1">
              <Clock size={12} />
              {state.phase === "upcoming"
                ? "Opens in"
                : state.phase === "depositing"
                  ? "Window closes in"
                  : state.phase === "transitioning"
                    ? "Claim opens in"
                    : state.phase === "claiming"
                      ? "Claim ends in"
                      : "Status"}
            </p>
            <p className="text-xl font-bold font-mono mt-1">
              {countdownTarget ? fmtCountdown(countdown) : "Closed"}
            </p>
            <p className="text-[11px] text-gray-400 dark:text-white/40 mt-0.5" data-testid="fair-window-summary">
              {depositWindowMins ? depositWindowMins + " min deposits" : "Same price for everyone"}
              {claimWindowSecs ? " · " + formatClaimWindowLabel(claimWindowSecs) + " to claim" : ""}
            </p>
          </div>

          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4">
            <p className="text-xs text-gray-500 dark:text-white/40">Clearing price per token</p>
            {clearing.hasPrice ? (
              <>
                <p
                  className="text-sm font-bold font-mono mt-1 break-all"
                  data-testid="fair-clearing-price"
                  title={formatPriceExact(clearing.price) + " " + quoteSym + " per token"}
                >
                  {formatPriceHuman(clearing.price)} {quoteSym}
                </p>
                <p
                  className="text-[11px] font-mono text-gray-400 dark:text-white/40 mt-0.5"
                  data-testid="fair-clearing-price-usd"
                  title={
                    clearingPriceUsd != null
                      ? "$" + formatPriceExact(clearingPriceUsd) + " per token"
                      : "USD price unavailable"
                  }
                >
                  ≈ {formatUsdPrice(clearingPriceUsd)}
                </p>
                <p className="text-[11px] text-gray-400 dark:text-white/40 mt-0.5" data-testid="fair-implied-fdv">
                  Implied FDV: {formatQuoteTotal(clearing.fdv, quoteSym)} {quoteSym}
                  {impliedFdvUsd != null ? " (" + formatUsdTotal(impliedFdvUsd) + ")" : ""}
                </p>
              </>
            ) : (
              <p className="text-sm font-bold font-mono mt-1">No deposits yet</p>
            )}
          </div>

          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4">
            <p className="text-xs text-gray-500 dark:text-white/40 flex items-center gap-1">
              <Users size={12} /> Pool Allocation
            </p>
            <p className="text-sm font-bold font-mono mt-1">{fmtCompact(poolTokens)} tokens</p>
            <p className="text-[11px] text-gray-400 dark:text-white/40 mt-0.5">
              {hasCreatorAllocation ? fmtPct(buyerPct) + " buyers · " + fmtPct(lpPct) + " LP · " + fmtPct(creatorPct) + " creator" : "Pro-rata to depositors"}
            </p>
          </div>
        </div>

        {/* Fair rules banner */}
        <div className="rounded-2xl border border-green-500/20 bg-green-500/5 px-4 py-3 text-xs text-green-700 dark:text-green-300 space-y-1">
          <p className="font-semibold flex items-center gap-1.5">
            <ShieldCheck size={14} /> Fair Launch Rules
          </p>
          <p className="text-green-700/80 dark:text-green-300/80 leading-relaxed">
            {hasCreatorAllocation
              ? fmtPct(buyerPct) + " of supply (" + fmtCompact(poolTokens) + ") splits pro-rata across depositors at one uniform price. " + fmtPct(lpPct) + " (" + fmtCompact(lpTokens) + ") + 95% of raised " + quoteSym + " graduate to Raydium LP (locked). " + fmtPct(creatorPct) + " (" + fmtCompact(creatorTokens) + ") goes to the creator. 5% fee on raised " + quoteSym + "."
              : `Supply splits pro-rata across depositors at one uniform price. Liquidity + 95% of raised ${quoteSym} graduate to Raydium LP (locked). 5% fee on raised ${quoteSym}.`}
          </p>
          {(minSol !== null || maxSol !== null) && (
            <p className="font-mono text-[11px] pt-0.5">
              {minSol !== null ? "Min: " + fmtQ(minSol) + " " + quoteSym : ""}
              {minSol !== null && maxSol !== null ? " · " : ""}
              {maxSol !== null ? "Max: " + fmtQ(maxSol) + " " + quoteSym + " / wallet" : ""}
            </p>
          )}
        </div>

        {/* Creator 1% claim card (only shown to creator if not yet auto-delivered) */}
        {isCreator && hasCreatorAllocation && !state.creatorClaimed && creatorElig.reason !== "Creator claim window ended." && (
          <div className="rounded-2xl border border-green-500/30 bg-green-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold flex items-center gap-1.5 text-green-700 dark:text-green-300">
                <Gift size={14} /> Creator Allocation Ready
              </p>
              <p className="text-xs text-green-700/80 dark:text-green-300/80 mt-0.5">
                Claim your {fmtPct(creatorPct)} supply ({fmtCompact(creatorTokens)} {state.token?.symbol || "tokens"}).
              </p>
            </div>
            <button
              type="button"
              onClick={doClaimCreator}
              disabled={busyAction !== null || !creatorElig.eligible}
              className="bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl px-4 py-2.5 transition cursor-pointer shrink-0 flex items-center gap-1.5"
            >
              {busyAction === "claimCreator" ? <Spinner size={12} /> : null}
              Claim {fmtPct(creatorPct)}
            </button>
            <FairActionCostLine kind="claim" hasBaseAta={hasBaseAta} className="w-full" />
            {!creatorElig.eligible && creatorElig.reason && (
              <p className="w-full text-xs text-green-700/80 dark:text-green-300/80">{creatorElig.reason}</p>
            )}
          </div>
        )}

        {/* User position */}
        {publicKey && userSol > 0 && (
          <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-gray-500 dark:text-white/40">Your deposit</p>
              <p className="text-lg font-bold font-mono">{fmtQ(userSol)} {quoteSym}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500 dark:text-white/40">
                {state.userClaimed ? "Claimed" : "Est. allocation"}
              </p>
              <p className="text-sm font-bold font-mono text-green-600 dark:text-green-400">
                {fmtCompact(userEstTokens)} {state.token?.symbol || "tokens"}
              </p>
            </div>
          </div>
        )}

        {/* Connect prompt if disconnected */}
        {!publicKey && (
          <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-4 space-y-2.5">
            <p className="text-xs text-gray-500 dark:text-white/50">Connect a wallet to deposit, withdraw, or claim.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => connect()}
                className="flex-1 bg-green-600 hover:bg-green-500 text-white text-xs font-semibold rounded-xl py-2.5 transition cursor-pointer"
              >
                Passkey wallet
              </button>
              <button
                type="button"
                onClick={() => connectExternal()}
                className="flex-1 border border-black/15 dark:border-white/15 hover:border-green-500/50 text-xs font-semibold rounded-xl py-2.5 transition cursor-pointer"
              >
                External wallet
              </button>
            </div>
          </div>
        )}

        {/* Deposit + Withdraw controls */}
        {state.phase === "depositing" && (
          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4 space-y-4">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-sm">Deposit {quoteSym}</h2>
                {publicKey && (
                  <FairDepositBalance
                    quoteSym={quoteSym}
                    balance={quoteBalance}
                    disabled={busyAction !== null}
                    onMax={(v) => {
                      depositTouched.current = true;
                      setDepositSol(v);
                    }}
                  />
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="0.001"
                  value={depositSol}
                  onChange={(e) => {
                    depositTouched.current = true;
                    setDepositSol(e.target.value);
                  }}
                  step={quoteSym === "USDC" ? "1" : "0.05"}
                  className="flex-1 bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-green-500"
                  placeholder={quoteSym === "USDC" ? "10" : "0.1"}
                />
                <button
                  type="button"
                  onClick={doDeposit}
                  disabled={busyAction !== null || !publicKey}
                  className="bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold rounded-xl px-5 py-2.5 transition cursor-pointer disabled:cursor-not-allowed text-sm flex items-center gap-1.5"
                >
                  {busyAction === "deposit" ? <Spinner size={14} /> : null}
                  Deposit
                </button>
              </div>
              <div className="flex gap-1.5">
                {depositPresets.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => {
                      depositTouched.current = true;
                      setDepositSol(amt);
                    }}
                    className="text-xs font-mono px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-green-500/15 hover:text-green-600 dark:hover:text-green-400 transition cursor-pointer"
                  >
                    {quoteSym === "USDC" ? "$" + amt : amt + " " + quoteSym}
                  </button>
                ))}
              </div>
            </div>

            {publicKey && userSol > 0 && (
              <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-2">
                <h3 className="font-medium text-xs text-gray-500 dark:text-white/50">
                  Withdraw {quoteSym} before window closes
                </h3>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.05"
                    min="0.001"
                    max={userSol}
                    value={withdrawSol}
                    onChange={(e) => setWithdrawSol(e.target.value)}
                    className="flex-1 bg-white dark:bg-black/60 border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-orange-400"
                    placeholder={"Max " + userSol.toFixed(4)}
                  />
                  <button
                    type="button"
                    onClick={doWithdraw}
                    disabled={busyAction !== null || !withdrawSol || !withdrawElig.eligible}
                    className="border border-black/15 dark:border-white/15 hover:border-orange-400/60 disabled:opacity-50 font-semibold rounded-xl px-4 py-2 transition cursor-pointer disabled:cursor-not-allowed text-xs flex items-center gap-1.5"
                  >
                    {busyAction === "withdraw" ? <Spinner size={12} /> : null}
                    Withdraw
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Trade (after graduation to Meteora or legacy Raydium) */}
        <FairTradeCard mint={mint} quoteSymbol={quoteSym} network={network} graduated={fairPoolTradable(state)} />

        {/* Meteora DAMM v2 live pool badge (once graduated) */}
        {state.graduationDex === "meteora" && state.meteoraGraduated && state.meteoraPool && (
          <div className="bg-green-500/5 border border-green-500/20 rounded-2xl p-4 flex items-center justify-between gap-3" data-testid="fair-meteora-live">
            <div className="space-y-0.5">
              <p className="font-semibold text-sm text-green-700 dark:text-green-300 flex items-center gap-1.5">
                <Check size={14} /> Meteora DAMM v2 LP Live (Permanently Locked)
              </p>
              <p className="text-xs text-gray-500 dark:text-white/40 font-mono">
                {state.meteoraPool.slice(0, 6)}…{state.meteoraPool.slice(-6)}
              </p>
            </div>
            <a
              href={"https://app.meteora.ag/dammv2/" + state.meteoraPool}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-green-600 hover:bg-green-500 text-white transition shrink-0"
            >
              View on Meteora
            </a>
          </div>
        )}

        {/* Meteora DAMM v2 graduation (one-click atomic settlement + permanent LP lock) */}
        {state.graduationDex === "meteora" && !state.meteoraGraduated && (
          state.meteoraGraduationBlockedReason && (state.phase === "ended" || (state.claimEndTs && nowSecs >= state.claimEndTs)) ? (
            <div className="bg-amber-500/5 border border-amber-500/25 rounded-2xl p-4 space-y-1.5" data-testid="fair-graduation-blocked">
              <h2 className="font-semibold text-sm text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <Check size={14} /> Meteora LP Unavailable
              </h2>
              <p className="text-xs text-amber-700/80 dark:text-amber-300/80 leading-relaxed">
                {state.meteoraGraduationBlockedReason}
              </p>
            </div>
          ) : canGraduateFairPool(state, nowSecs) ? (
            <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4 space-y-2.5" data-testid="fair-graduation-card">
              <h2 className="font-semibold text-sm flex items-center gap-1.5">
                <Zap size={14} className="text-green-500" /> Create Meteora LP
              </h2>
              <p className="text-xs text-gray-500 dark:text-white/40">
                {"The claim window has ended. Anyone can now create and permanently lock the Meteora DAMM v2 pool with 95% of raised " + quoteSym + " and 47.5% LP tokens at the exact clearing price."}
              </p>
              <button
                type="button"
                onClick={doGraduate}
                disabled={busyAction !== null}
                className="bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-2.5 transition cursor-pointer disabled:cursor-not-allowed text-sm flex items-center gap-1.5"
              >
                {busyAction === "graduate" ? <Spinner size={14} /> : null}
                Create Meteora LP
              </button>
              <FairActionCostLine kind="graduation" dex="meteora" />
            </div>
          ) : null
        )}

        {/* Legacy Raydium Step 1: Trigger settlement (only after the claim window ends, until graduated) */}
        {state.graduationDex !== "meteora" && canTriggerFairSettlement(state, nowSecs) && (
          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4 space-y-2.5">
            <h2 className="font-semibold text-sm flex items-center gap-1.5">
              <Zap size={14} className="text-yellow-500" /> Settle Launch Pool
            </h2>
            <p className="text-xs text-gray-500 dark:text-white/40">
              {`After the claim window ends, anyone can trigger settlement to route 95% of raised ${quoteSym} to Raydium LP and 5% to the fee bucket.`}
            </p>
            <button
              type="button"
              onClick={doTrigger}
              disabled={busyAction !== null || !publicKey}
              className="bg-yellow-500 hover:bg-yellow-400 disabled:opacity-50 text-black font-semibold rounded-xl px-4 py-2.5 transition cursor-pointer disabled:cursor-not-allowed text-sm flex items-center gap-1.5"
            >
              {busyAction === "trigger" ? <Spinner size={14} /> : null}
              Trigger settlement
            </button>
            <FairActionCostLine kind="settlement" />
          </div>
        )}

        {/* Legacy Raydium Step 2: Create Raydium CPMM LP (after settlement is triggered, until graduated) */}
        {state.graduationDex !== "meteora" && state.settlementTriggered && !state.raydiumGraduated && (
          state.raydiumGraduationBlockedReason ? (
            <div className="bg-amber-500/5 border border-amber-500/25 rounded-2xl p-4 space-y-1.5" data-testid="fair-graduation-blocked">
              <h2 className="font-semibold text-sm text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <Check size={14} /> Settlement Complete — Raydium LP Blocked
              </h2>
              <p className="text-xs text-amber-700/80 dark:text-amber-300/80 leading-relaxed">
                {"Step 1 settlement already completed and routed raised " + quoteSym + " to the Raydium and fee buckets. "}
                {state.raydiumGraduationBlockedReason}
              </p>
            </div>
          ) : canGraduateFairPool(state, nowSecs) ? (
            <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4 space-y-2.5" data-testid="fair-graduation-card">
              <h2 className="font-semibold text-sm flex items-center gap-1.5">
                <Zap size={14} className="text-green-500" /> Create Raydium LP
              </h2>
              <p className="text-xs text-gray-500 dark:text-white/40">
                {"Settlement is complete. Anyone can now create the locked Raydium CPMM pool with the routed " + quoteSym + " and LP tokens so trading goes live."}
              </p>
              <button
                type="button"
                onClick={doGraduate}
                disabled={busyAction !== null || !publicKey || lowSolForGraduation}
                className="bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-2.5 transition cursor-pointer disabled:cursor-not-allowed text-sm flex items-center gap-1.5"
              >
                {busyAction === "graduate" ? <Spinner size={14} /> : null}
                Create Raydium LP
              </button>
              <FairActionCostLine kind="graduation" dex="raydium" />
              {lowSolForGraduation && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {"Needs at least " + RAYDIUM_GRADUATION_MIN_BALANCE_SOL + " SOL in your wallet to cover the Raydium CPMM pool creation fee and rent."}
                </p>
              )}
            </div>
          ) : null
        )}

        {/* Claim */}
        {(state.phase === "claiming" || state.phase === "ended") && (
          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl p-4 space-y-2.5">
            <h2 className="font-semibold text-sm">Claim your tokens</h2>
            <p className="text-xs text-gray-500 dark:text-white/40">
              {`Your share of the Fair pool is strictly proportional to your ${quoteSym} deposit.`}
            </p>
            <button
              type="button"
              onClick={doClaim}
              disabled={busyAction !== null || !claimElig.eligible}
              className="bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-2.5 transition cursor-pointer disabled:cursor-not-allowed text-sm flex items-center gap-1.5"
            >
              {busyAction === "claim" ? <Spinner size={14} /> : null}
              {state.userClaimed ? "Already claimed" : "Claim tokens"}
            </button>
            <FairActionCostLine kind="claim" hasBaseAta={hasBaseAta} />
            {!claimElig.eligible && claimElig.reason && (
              <p className="text-xs text-gray-500 dark:text-white/50" data-testid="fair-claim-reason">
                {claimElig.reason}
              </p>
            )}
          </div>
        )}

        {txMsg && <p className="text-green-600 dark:text-green-400 text-sm font-medium">{txMsg}</p>}
        {txError && <p className="text-red-500 text-sm break-words">{txError}</p>}

        {/* On-chain accounts */}
        <div className="text-xs text-gray-400 dark:text-white/30 space-y-1 border-t border-black/10 dark:border-white/10 pt-4">
          {launchAccountAddr && (
            <p>Pool account: <span className="font-mono break-all">{launchAccountAddr}</span></p>
          )}
          {state.launchPoolBucket && (
            <p>Launch pool: <span className="font-mono break-all">{state.launchPoolBucket}</span></p>
          )}
          {state.raydiumBucket && (
            <p>Raydium LP vault: <span className="font-mono break-all">{state.raydiumBucket}</span></p>
          )}
        </div>
      </main>
    </div>
  );
}
