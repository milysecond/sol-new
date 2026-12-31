/**
 * sol.new WhatsApp Bot command parser & handler.
 *
 * Covers all three v1 pillars:
 * 1. Wallet + send/receive (link passkey wallet, live mainnet balances, pay links, pre-filled send links)
 * 2. Gifts & claims (pre-filled gift links for SOL/USDC/tokens/NFTs, claim links)
 * 3. Meteora Curve token launches (preview + interactive confirm/cancel, 2/day UTC limit, Solana v1 tx)
 */
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { cleanSolanaAddress, parseSolanaAddress } from "@/lib/solana-address";
import { mainnetRpcUrl } from "@/lib/rpc-server";
import { getUsdcBalance, USDC_MAINNET_MINT } from "@/lib/usdc";
import {
  sendWhatsAppButtons,
  sendWhatsAppText,
  type WhatsAppInboundMessage,
  type WhatsAppReplyButton,
} from "@/lib/whatsapp-api";
import {
  checkAndIncrementLaunchRateLimit,
  consumePendingAction,
  createLinkToken,
  createPendingAction,
  decrementLaunchRateLimit,
  getWhatsAppUser,
  unlinkWhatsAppWallet,
  upsertWhatsAppUser,
  type WhatsAppPendingActionRow,
  type WhatsAppUserRow,
} from "@/lib/whatsapp-db";
import {
  buildPrefilledCurveUrl,
  executeWhatsAppCurveLaunch,
  type WhatsAppCurveLaunchInput,
  type WhatsAppCurveLaunchResult,
} from "@/lib/whatsapp-launch";

export const WHATSAPP_MAX_LAUNCHES_PER_DAY = 2;

export interface WalletBalanceSnapshot {
  sol: number;
  usdc: number;
  otherTokens: Array<{ mint: string; symbol: string; uiAmount: number }>;
}

export interface PendingLaunchPayload extends Record<string, unknown> {
  name: string;
  symbol: string;
  description?: string;
  mediaId?: string;
  mimeType?: string;
}

export type BotReply =
  | { type: "text"; body: string }
  | { type: "buttons"; body: string; buttons: WhatsAppReplyButton[] };

export interface WhatsAppBotDeps {
  getUser: (phone: string) => Promise<WhatsAppUserRow | null>;
  upsertUser: (
    phone: string,
    patch: { walletAddress?: string | null; profileName?: string | null; network?: "mainnet" | "devnet" },
  ) => Promise<void>;
  unlinkWallet: (phone: string) => Promise<void>;
  createLinkToken: (phone: string) => Promise<string>;
  createPendingAction: <T extends Record<string, unknown>>(
    phone: string,
    kind: string,
    payload: T,
  ) => Promise<string>;
  consumePendingAction: <T = Record<string, unknown>>(
    id: string,
    phone: string,
  ) => Promise<WhatsAppPendingActionRow<T> | null>;
  checkLaunchLimit: (
    phone: string,
    maxPerDay?: number,
  ) => Promise<{ allowed: boolean; count: number; remaining: number; limit: number; dayKey: string }>;
  refundLaunchLimit: (phone: string, dayKey: string) => Promise<void>;
  fetchBalances: (walletAddress: string) => Promise<WalletBalanceSnapshot>;
  executeLaunch: (input: WhatsAppCurveLaunchInput) => Promise<WhatsAppCurveLaunchResult>;
  sendText: (to: string, body: string) => Promise<{ ok: boolean; status: number; error?: string }>;
  sendButtons: (
    to: string,
    body: string,
    buttons: WhatsAppReplyButton[],
  ) => Promise<{ ok: boolean; status: number; error?: string }>;
}

/** Format numbers >= 1,000 with thousands commas; trim trailing decimal zeroes. */
export function formatNumberWithCommas(n: number, maxDecimals = 4): string {
  if (!Number.isFinite(n)) return "0";
  const abs = Math.abs(n);
  if (abs >= 1_000) {
    return n.toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: Math.min(2, maxDecimals),
    });
  }
  const decimals = abs >= 1 ? Math.min(4, maxDecimals) : Math.min(6, maxDecimals);
  return Number(n.toFixed(decimals)).toString();
}

export function shortAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

export type ParsedWhatsAppCommand =
  | { kind: "menu" }
  | { kind: "wallet" }
  | { kind: "receive" }
  | { kind: "link"; address?: string }
  | { kind: "unlink" }
  | { kind: "send"; amount?: string; token?: string; recipient?: string; error?: string }
  | { kind: "gift"; amount?: string; token?: string; error?: string }
  | { kind: "claim" }
  | {
      kind: "launch";
      name?: string;
      symbol?: string;
      description?: string;
      mediaId?: string;
      mimeType?: string;
      error?: string;
    }
  | { kind: "launch_confirm"; actionId: string }
  | { kind: "launch_cancel"; actionId: string }
  | { kind: "unknown"; raw: string };

const SYMBOL_RE = /^[A-Za-z0-9]{2,10}$/;
const AMOUNT_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

function parseLaunchArgs(rest: string, mediaId?: string, mimeType?: string): ParsedWhatsAppCommand {
  const trimmed = rest.trim();
  if (!trimmed) {
    return { kind: "launch", mediaId, mimeType };
  }

  let name = "";
  let remainder = "";

  // Support quoted multi-word names: launch "Doge Cat" $DCAT optional desc
  const quoted = /^["'“]([^"'”]+)["'”]\s*(.*)$/.exec(trimmed);
  if (quoted) {
    name = quoted[1].trim();
    remainder = quoted[2].trim();
  } else {
    // Find first token starting with $ as explicit ticker, or default to 2nd word
    const parts = trimmed.split(/\s+/);
    const dollarIdx = parts.findIndex((p, idx) => idx > 0 && /^\$[A-Za-z0-9]{2,10}$/.test(p));
    if (dollarIdx > 0) {
      name = parts.slice(0, dollarIdx).join(" ").trim();
      remainder = parts.slice(dollarIdx).join(" ").trim();
    } else if (parts.length >= 2) {
      name = parts[0].trim();
      remainder = parts.slice(1).join(" ").trim();
    } else {
      return {
        kind: "launch",
        error: "Include both a token name and ticker, e.g. *launch MoonCat $MCAT*",
      };
    }
  }

  if (!remainder) {
    return {
      kind: "launch",
      error: "Include a ticker (2–10 letters/numbers), e.g. *launch MoonCat $MCAT*",
    };
  }

  const remParts = remainder.split(/\s+/);
  const rawSymbol = remParts[0].replace(/^\$+/, "").toUpperCase();
  const description = remParts.slice(1).join(" ").trim() || undefined;

  if (!name || new TextEncoder().encode(name).byteLength > 32) {
    return { kind: "launch", error: "Token name must be 1–32 characters." };
  }
  if (!SYMBOL_RE.test(rawSymbol)) {
    return {
      kind: "launch",
      error: "Ticker must be 2–10 letters or numbers (no spaces), e.g. *launch MoonCat $MCAT*.",
    };
  }

  return {
    kind: "launch",
    name,
    symbol: rawSymbol,
    description,
    mediaId,
    mimeType,
  };
}

/** Pure command parser for text, interactive button/list callbacks, and image captions. */
export function parseWhatsAppCommand(msg: WhatsAppInboundMessage): ParsedWhatsAppCommand {
  if (msg.kind === "button" || msg.kind === "list") {
    const id = (msg.buttonId || "").trim();
    if (id === "btn_wallet") return { kind: "wallet" };
    if (id === "btn_receive") return { kind: "receive" };
    if (id === "btn_gift") return { kind: "gift" };
    if (id === "btn_launch") return { kind: "launch" };
    if (id === "btn_menu") return { kind: "menu" };
    if (id.startsWith("launch_confirm:")) {
      const actionId = id.slice("launch_confirm:".length).trim();
      if (actionId) return { kind: "launch_confirm", actionId };
    }
    if (id.startsWith("launch_cancel:")) {
      const actionId = id.slice("launch_cancel:".length).trim();
      if (actionId) return { kind: "launch_cancel", actionId };
    }
  }

  const rawText = (msg.kind === "image" ? msg.caption : msg.text) ?? "";
  const cleaned = rawText.trim().replace(/^\/+/, "");
  if (!cleaned) {
    if (msg.kind === "image") {
      return {
        kind: "launch",
        error: "To launch a token with that image, resend it with caption: *launch <Name> <SYMBOL>*",
      };
    }
    return { kind: "menu" };
  }

  const lower = cleaned.toLowerCase();
  const [firstRaw, ...restTokens] = cleaned.split(/\s+/);
  const cmd = firstRaw.toLowerCase();
  const rest = restTokens.join(" ").trim();

  if (["menu", "help", "hi", "hello", "hey", "start", "?"].includes(lower) || ["menu", "help", "start"].includes(cmd)) {
    return { kind: "menu" };
  }

  if (["wallet", "balance", "bal", "balances"].includes(cmd)) {
    return { kind: "wallet" };
  }

  if (["receive", "address", "addr", "deposit"].includes(cmd)) {
    return { kind: "receive" };
  }

  if (cmd === "unlink" || cmd === "disconnect") {
    return { kind: "unlink" };
  }

  if (cmd === "link" || cmd === "connect") {
    if (!rest) return { kind: "link" };
    const candidate = parseSolanaAddress(rest)?.toBase58() ?? null;
    if (candidate) return { kind: "link", address: candidate };
    return { kind: "link" };
  }

  if (cmd === "send" || cmd === "pay") {
    if (!rest) return { kind: "send" };
    // Formats: "send 0.5 SOL to <addr>" or "send 10 USDC <addr>"
    const m = /^([0-9.,]+)\s+([A-Za-z0-9$]{2,44})\s+(?:to\s+)?(\S+)$/i.exec(rest);
    if (!m) {
      return {
        kind: "send",
        error: "Use format: *send <amount> <SOL|USDC> to <address>*\nExample: send 0.25 SOL to 7xKX...9pQz",
      };
    }
    const amtStr = m[1].replace(/,/g, "");
    const amtNum = Number(amtStr);
    if (!AMOUNT_RE.test(amtStr) || !Number.isFinite(amtNum) || amtNum <= 0) {
      return { kind: "send", error: "Enter a valid positive amount, e.g. *send 0.25 SOL to <address>*" };
    }
    const rawToken = m[2].replace(/^\$+/, "");
    const token = /^(sol|usdc)$/i.test(rawToken) ? rawToken.toUpperCase() : rawToken;
    const rawRecipient = m[3];
    const validAddr = parseSolanaAddress(rawRecipient)?.toBase58() ?? null;
    const cleanedRecipient = cleanSolanaAddress(rawRecipient);
    const isDomain = /^[a-z0-9_-]{1,63}\.sol$/i.test(cleanedRecipient);
    if (!validAddr && !isDomain) {
      return { kind: "send", error: "That doesn't look like a valid Solana address or .sol domain." };
    }
    return {
      kind: "send",
      amount: amtStr,
      token,
      recipient: validAddr || cleanedRecipient.toLowerCase(),
    };
  }

  if (cmd === "gift") {
    if (!rest) return { kind: "gift" };
    const m = /^([0-9.,]+)\s+([A-Za-z0-9$]{2,44})$/i.exec(rest);
    if (!m) {
      return {
        kind: "gift",
        error: "Use format: *gift <amount> <SOL|USDC>*\nExample: gift 0.1 SOL or gift 5 USDC",
      };
    }
    const amtStr = m[1].replace(/,/g, "");
    const amtNum = Number(amtStr);
    if (!AMOUNT_RE.test(amtStr) || !Number.isFinite(amtNum) || amtNum <= 0) {
      return { kind: "gift", error: "Enter a valid positive amount, e.g. *gift 0.1 SOL*" };
    }
    const rawToken = m[2].replace(/^\$+/, "");
    const token = /^(sol|usdc)$/i.test(rawToken) ? rawToken.toUpperCase() : rawToken;
    return { kind: "gift", amount: amtStr, token };
  }

  if (cmd === "claim" || cmd === "gifts") {
    return { kind: "claim" };
  }

  if (cmd === "launch" || cmd === "create") {
    return parseLaunchArgs(rest, msg.mediaId, msg.mimeType);
  }

  return { kind: "unknown", raw: cleaned };
}

export async function fetchMainnetBalances(walletAddress: string): Promise<WalletBalanceSnapshot> {
  const conn = new Connection(mainnetRpcUrl(), "confirmed");
  const owner = new PublicKey(walletAddress);

  const [lamports, usdc, parsedTokens] = await Promise.all([
    conn.getBalance(owner, "confirmed").catch(() => 0),
    getUsdcBalance(conn, owner, "mainnet").catch(() => 0),
    conn
      .getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }, "confirmed")
      .catch(() => ({ value: [] })),
  ]);

  const otherTokens: Array<{ mint: string; symbol: string; uiAmount: number }> = [];
  for (const item of parsedTokens.value) {
    const info = (item.account.data as { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null } } } })
      ?.parsed?.info;
    const mint = info?.mint;
    const uiAmount = Number(info?.tokenAmount?.uiAmount ?? 0);
    if (!mint || mint === USDC_MAINNET_MINT || !(uiAmount > 0)) continue;
    otherTokens.push({ mint, symbol: shortAddress(mint), uiAmount });
  }
  otherTokens.sort((a, b) => b.uiAmount - a.uiAmount);

  return {
    sol: lamports / LAMPORTS_PER_SOL,
    usdc,
    otherTokens: otherTokens.slice(0, 3),
  };
}

export function createDefaultWhatsAppBotDeps(): WhatsAppBotDeps {
  return {
    getUser: getWhatsAppUser,
    upsertUser: upsertWhatsAppUser,
    unlinkWallet: unlinkWhatsAppWallet,
    createLinkToken: (phone) => createLinkToken(phone),
    createPendingAction: (phone, kind, payload) => createPendingAction(phone, kind, payload),
    consumePendingAction: (id, phone) => consumePendingAction(id, phone),
    checkLaunchLimit: (phone, maxPerDay = WHATSAPP_MAX_LAUNCHES_PER_DAY) =>
      checkAndIncrementLaunchRateLimit(phone, maxPerDay),
    refundLaunchLimit: decrementLaunchRateLimit,
    fetchBalances: fetchMainnetBalances,
    executeLaunch: executeWhatsAppCurveLaunch,
    sendText: sendWhatsAppText,
    sendButtons: sendWhatsAppButtons,
  };
}

function menuReply(profileName?: string): BotReply {
  const greeting = profileName ? `Hey ${profileName}!` : "Hey!";
  return {
    type: "buttons",
    body: `${greeting} Welcome to *sol.new* on WhatsApp.\n\nWhat would you like to do?\n• *wallet* — check balances & send\n• *gift 5 USDC* — create a gift link\n• launch tokens at https://sol.new`,
    buttons: [
      { id: "btn_wallet", title: "Wallet" },
      { id: "btn_gift", title: "Send Gift" },
      { id: "btn_launch", title: "Launch Token" },
    ],
  };
}

async function buildLinkPromptReply(phone: string, deps: WhatsAppBotDeps): Promise<BotReply> {
  const token = await deps.createLinkToken(phone);
  return {
    type: "text",
    body: `Link your *sol.new* passkey wallet in one tap (valid 15 min):\nhttps://sol.new/whatsapp?link=${encodeURIComponent(token)}\n\nOr reply *link <solana-address>* for watch-only balance checks.`,
  };
}

/** Generate the bot reply for an inbound WhatsApp message (and dispatch it via deps). */
export async function handleWhatsAppMessage(
  msg: WhatsAppInboundMessage,
  deps: WhatsAppBotDeps = createDefaultWhatsAppBotDeps(),
): Promise<BotReply> {
  // Keep profile name fresh without clobbering linked wallet.
  if (msg.profileName) {
    await deps.upsertUser(msg.from, { profileName: msg.profileName }).catch(() => {});
  }

  const parsed = parseWhatsAppCommand(msg);
  let reply: BotReply;

  switch (parsed.kind) {
    case "menu": {
      reply = menuReply(msg.profileName);
      break;
    }

    case "link": {
      if (parsed.address) {
        await deps.upsertUser(msg.from, { walletAddress: parsed.address });
        reply = {
          type: "buttons",
          body: `Watch-only wallet linked: *${shortAddress(parsed.address)}*\n\nReply *wallet* anytime to check balances, or *unlink* to remove it.`,
          buttons: [
            { id: "btn_wallet", title: "Wallet" },
            { id: "btn_receive", title: "Receive" },
            { id: "btn_gift", title: "Send Gift" },
          ],
        };
      } else {
        reply = await buildLinkPromptReply(msg.from, deps);
      }
      break;
    }

    case "unlink": {
      await deps.unlinkWallet(msg.from);
      reply = {
        type: "buttons",
        body: "Wallet unlinked from WhatsApp. Reply *link* whenever you want to reconnect.",
        buttons: [
          { id: "btn_wallet", title: "Wallet" },
          { id: "btn_gift", title: "Send Gift" },
          { id: "btn_launch", title: "Launch Token" },
        ],
      };
      break;
    }

    case "wallet": {
      const user = await deps.getUser(msg.from);
      if (!user?.walletAddress) {
        reply = await buildLinkPromptReply(msg.from, deps);
        break;
      }
      const bal = await deps.fetchBalances(user.walletAddress);
      const lines = [
        `*sol.new Wallet* (${shortAddress(user.walletAddress)})`,
        `• SOL: *${formatNumberWithCommas(bal.sol, 4)}*`,
        `• USDC: *${formatNumberWithCommas(bal.usdc, 2)}*`,
      ];
      for (const tok of bal.otherTokens) {
        lines.push(`• ${tok.symbol}: *${formatNumberWithCommas(tok.uiAmount, 4)}*`);
      }
      lines.push("", "Send with: *send 0.1 SOL to <address>*");
      reply = {
        type: "buttons",
        body: lines.join("\n"),
        buttons: [
          { id: "btn_receive", title: "Receive" },
          { id: "btn_gift", title: "Send Gift" },
          { id: "btn_launch", title: "Launch Token" },
        ],
      };
      break;
    }

    case "receive": {
      const user = await deps.getUser(msg.from);
      if (!user?.walletAddress) {
        reply = await buildLinkPromptReply(msg.from, deps);
        break;
      }
      reply = {
        type: "text",
        body: `*Your Solana address:*\n${user.walletAddress}\n\nShareable pay link:\nhttps://sol.new/pay?to=${encodeURIComponent(user.walletAddress)}`,
      };
      break;
    }

    case "send": {
      if (parsed.error) {
        reply = { type: "text", body: parsed.error };
        break;
      }
      if (!parsed.amount || !parsed.token || !parsed.recipient) {
        reply = {
          type: "text",
          body: "Send SOL or USDC safely with your passkey:\n*send 0.25 SOL to <address>*\n*send 10 USDC to <address>*\n\nOr open https://sol.new/wallet/send",
        };
        break;
      }
      const qs = new URLSearchParams({
        to: parsed.recipient,
        amount: parsed.amount,
        token: parsed.token,
      });
      reply = {
        type: "text",
        body: `Tap to sign and send *${formatNumberWithCommas(Number(parsed.amount), 6)} ${parsed.token}* to *${shortAddress(parsed.recipient)}* with your passkey:\nhttps://sol.new/wallet/send?${qs.toString()}`,
      };
      break;
    }

    case "gift": {
      if (parsed.error) {
        reply = { type: "text", body: parsed.error };
        break;
      }
      if (!parsed.amount || !parsed.token) {
        reply = {
          type: "text",
          body: "Create a Solana gift link for SOL, USDC, SPL tokens, or NFTs (including Core & cNFTs):\n\nReply *gift 0.1 SOL* or *gift 5 USDC*, or open:\nhttps://sol.new/gift",
        };
        break;
      }
      const qs = new URLSearchParams({ amount: parsed.amount, token: parsed.token });
      reply = {
        type: "text",
        body: `Tap to create your *${formatNumberWithCommas(Number(parsed.amount), 6)} ${parsed.token}* gift link:\nhttps://sol.new/gift?${qs.toString()}`,
      };
      break;
    }

    case "claim": {
      reply = {
        type: "text",
        body: "Have a *sol.new* gift link? Open it or visit https://sol.new/claim to claim straight into your passkey wallet (0 SOL gas needed).",
      };
      break;
    }

    case "launch": {
      reply = {
        type: "text",
        body: "Token launches on WhatsApp are switched off. To launch a token, open https://sol.new in your browser and sign with your passkey or browser wallet.",
      };
      break;
      if (parsed.error) {
        reply = { type: "text", body: parsed.error };
        break;
      }
      if (!parsed.name || !parsed.symbol) {
        reply = {
          type: "text",
          body: "Launch a Solana token on a *Meteora Curve* for *0 SOL*:\n\nReply *launch <Name> <SYMBOL> [description]*\nExample: *launch MoonCat $MCAT The cosmic cat*\n\nTip: attach a photo with that caption to use it as your token icon!",
        };
        break;
      }

      const actionId = await deps.createPendingAction<PendingLaunchPayload>(msg.from, "launch", {
        name: parsed.name,
        symbol: parsed.symbol,
        description: parsed.description,
        mediaId: parsed.mediaId,
        mimeType: parsed.mimeType,
      });

      const lines = [
        "*Token Launch Preview*",
        `• Name: *${parsed.name}*`,
        `• Ticker: *$${parsed.symbol}*`,
        "• Mode: Meteora Curve (Config v3) — *0 SOL* sponsored",
        `• Icon: ${parsed.mediaId ? "Attached image" : "Auto-generated badge"}`,
      ];
      if (parsed.description) {
        lines.push(`• About: ${parsed.description.slice(0, 140)}`);
      }
      lines.push("", "Ready to launch on Solana mainnet?");

      reply = {
        type: "buttons",
        body: lines.join("\n"),
        buttons: [
          { id: `launch_confirm:${actionId}`, title: "Confirm Launch" },
          { id: `launch_cancel:${actionId}`, title: "Cancel" },
        ],
      };
      break;
    }

    case "launch_confirm": {
      reply = {
        type: "text",
        body: "Token launches on WhatsApp are switched off. To launch a token, open https://sol.new in your browser and sign with your passkey or browser wallet.",
      };
      break;
      const action = await deps.consumePendingAction<PendingLaunchPayload>(parsed.actionId, msg.from);
      if (!action || action.kind !== "launch") {
        reply = {
          type: "text",
          body: "That launch preview expired or was already used. Send *launch <Name> <SYMBOL>* to start a fresh one.",
        };
        break;
      }

      const limit = await deps.checkLaunchLimit(msg.from, WHATSAPP_MAX_LAUNCHES_PER_DAY);
      if (!limit.allowed) {
        const prefill = buildPrefilledCurveUrl(action.payload);
        reply = {
          type: "text",
          body: `You've hit today's WhatsApp limit (${limit.limit} launches/day UTC). You can still launch directly on sol.new:\n${prefill}`,
        };
        break;
      }

      const user = await deps.getUser(msg.from);
      const res = await deps.executeLaunch({
        name: action.payload.name,
        symbol: action.payload.symbol,
        description: action.payload.description,
        mediaId: action.payload.mediaId,
        creatorWallet: user?.walletAddress ?? null,
      });

      if (!res.ok) {
        await deps.refundLaunchLimit(msg.from, limit.dayKey).catch(() => {});
        reply = {
          type: "text",
          body: `${res.error}\n${res.fallbackUrl}`,
        };
        break;
      }

      reply = {
        type: "text",
        body: `*$${action.payload.symbol}* is LIVE on Solana!\n\n• Token page: ${res.tokenUrl}\n• Meteora Curve: ${res.meteoraUrl}\n• Mint: ${res.mint}`,
      };
      break;
    }

    case "launch_cancel": {
      await deps.consumePendingAction(parsed.actionId, msg.from);
      reply = {
        type: "buttons",
        body: "Token launch cancelled. No transaction was sent.",
        buttons: [
          { id: "btn_wallet", title: "Wallet" },
          { id: "btn_gift", title: "Send Gift" },
          { id: "btn_launch", title: "Launch Token" },
        ],
      };
      break;
    }

    default: {
      reply = {
        type: "buttons",
        body: "Didn't catch that — try *wallet*, *gift 5 USDC*, or *claim*. To launch a token, visit https://sol.new.",
        buttons: [
          { id: "btn_wallet", title: "Wallet" },
          { id: "btn_gift", title: "Send Gift" },
          { id: "btn_launch", title: "Launch Token" },
        ],
      };
      break;
    }
  }

  if (reply.type === "buttons") {
    await deps.sendButtons(msg.from, reply.body, reply.buttons);
  } else {
    await deps.sendText(msg.from, reply.body);
  }

  return reply;
}
