import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import {
  computeWhatsAppSignature,
  constantTimeEqual,
  maskPhone,
  normalizePhone,
  parseWhatsAppWebhook,
  verifyWhatsAppSignature,
  type WhatsAppInboundMessage,
  type WhatsAppReplyButton,
} from "@/lib/whatsapp-api";
import {
  formatNumberWithCommas,
  handleWhatsAppMessage,
  parseWhatsAppCommand,
  WHATSAPP_MAX_LAUNCHES_PER_DAY,
  type WhatsAppBotDeps,
} from "@/lib/whatsapp-bot";
import type { WhatsAppPendingActionRow, WhatsAppUserRow } from "@/lib/whatsapp-db";

// ── Webhook signature & verification helpers ─────────────────────────────────

test("HMAC-SHA256 X-Hub-Signature-256 verification (valid, invalid, missing)", async () => {
  const secret = "test-meta-app-secret-123";
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const validSig = await computeWhatsAppSignature(body, secret);

  assert.match(validSig, /^sha256=[0-9a-f]{64}$/);
  assert.equal(await verifyWhatsAppSignature(body, validSig, secret), true);
  assert.equal(await verifyWhatsAppSignature(body, validSig.toUpperCase(), secret), true);
  assert.equal(await verifyWhatsAppSignature(body + " ", validSig, secret), false);
  assert.equal(await verifyWhatsAppSignature(body, "sha256=" + "0".repeat(64), secret), false);
  assert.equal(await verifyWhatsAppSignature(body, null, secret), false);
  assert.equal(await verifyWhatsAppSignature(body, "", secret), false);
  assert.equal(await verifyWhatsAppSignature(body, "invalid-header", secret), false);
  assert.equal(await verifyWhatsAppSignature(body, validSig, ""), false);
});

test("constantTimeEqual handles equal, different, and differing lengths", () => {
  assert.equal(constantTimeEqual("verify-token-xyz", "verify-token-xyz"), true);
  assert.equal(constantTimeEqual("verify-token-xyz", "verify-token-xyZ"), false);
  assert.equal(constantTimeEqual("short", "longer-token"), false);
  assert.equal(constantTimeEqual("", ""), true);
});

test("phone normalization & masking", () => {
  assert.equal(normalizePhone("+61 412 345 678"), "61412345678");
  assert.equal(normalizePhone("1-415-555-2671"), "14155552671");
  assert.equal(normalizePhone("123"), null);
  assert.equal(normalizePhone("1234567890123456"), null);
  assert.equal(maskPhone("61412345678"), "+61 •••• 5678");
});

test("formatNumberWithCommas formats numbers >= 1,000 with commas", () => {
  assert.equal(formatNumberWithCommas(0), "0");
  assert.equal(formatNumberWithCommas(0.123456, 6), "0.123456");
  assert.equal(formatNumberWithCommas(42.5), "42.5");
  assert.equal(formatNumberWithCommas(1000), "1,000");
  assert.equal(formatNumberWithCommas(12345.678), "12,345.68");
  assert.equal(formatNumberWithCommas(1000000), "1,000,000");
});

test("parseWhatsAppWebhook extracts text, buttons, list, images and ignores status updates", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: "61412345678", profile: { name: "Sal" } }],
              messages: [
                { id: "wamid.1", from: "61412345678", type: "text", text: { body: "wallet" } },
                {
                  id: "wamid.2",
                  from: "61412345678",
                  type: "interactive",
                  interactive: {
                    type: "button_reply",
                    button_reply: { id: "launch_confirm:act1", title: "Confirm Launch" },
                  },
                },
                {
                  id: "wamid.3",
                  from: "61412345678",
                  type: "image",
                  image: { id: "media_999", mime_type: "image/png", caption: "launch CatCoin $CAT" },
                },
              ],
              statuses: [{ id: "wamid.status", status: "delivered" }],
            },
          },
        ],
      },
    ],
  };

  const msgs = parseWhatsAppWebhook(payload);
  assert.equal(msgs.length, 3);
  assert.equal(msgs[0].kind, "text");
  assert.equal(msgs[0].profileName, "Sal");
  assert.equal(msgs[0].text, "wallet");
  assert.equal(msgs[1].kind, "button");
  assert.equal(msgs[1].buttonId, "launch_confirm:act1");
  assert.equal(msgs[2].kind, "image");
  assert.equal(msgs[2].mediaId, "media_999");
  assert.equal(msgs[2].caption, "launch CatCoin $CAT");

  // Status-only payload produces 0 inbound messages
  const statusOnly = {
    entry: [{ changes: [{ value: { statuses: [{ id: "wamid.s1", status: "read" }] } }] }],
  };
  assert.equal(parseWhatsAppWebhook(statusOnly).length, 0);
});

// ── Command parsing ──────────────────────────────────────────────────────────

const sampleAddr = Keypair.generate().publicKey.toBase58();

function textMsg(text: string, id = "m1"): WhatsAppInboundMessage {
  return { messageId: id, from: "61412345678", profileName: "Sal", kind: "text", text };
}

test("parseWhatsAppCommand handles core commands", () => {
  assert.equal(parseWhatsAppCommand(textMsg("hi")).kind, "menu");
  assert.equal(parseWhatsAppCommand(textMsg("help")).kind, "menu");
  assert.equal(parseWhatsAppCommand(textMsg("wallet")).kind, "wallet");
  assert.equal(parseWhatsAppCommand(textMsg("balance")).kind, "wallet");
  assert.equal(parseWhatsAppCommand(textMsg("receive")).kind, "receive");
  assert.equal(parseWhatsAppCommand(textMsg("claim")).kind, "claim");
  assert.equal(parseWhatsAppCommand(textMsg("unlink")).kind, "unlink");

  const linked = parseWhatsAppCommand(textMsg(`link ${sampleAddr}`));
  assert.equal(linked.kind, "link");
  if (linked.kind === "link") assert.equal(linked.address, sampleAddr);

  const sendCmd = parseWhatsAppCommand(textMsg(`send 0.5 sol to ${sampleAddr}`));
  assert.equal(sendCmd.kind, "send");
  if (sendCmd.kind === "send") {
    assert.equal(sendCmd.amount, "0.5");
    assert.equal(sendCmd.token, "SOL");
    assert.equal(sendCmd.recipient, sampleAddr);
  }

  const giftCmd = parseWhatsAppCommand(textMsg("gift 25 usdc"));
  assert.equal(giftCmd.kind, "gift");
  if (giftCmd.kind === "gift") {
    assert.equal(giftCmd.amount, "25");
    assert.equal(giftCmd.token, "USDC");
  }

  const launchCmd = parseWhatsAppCommand(textMsg("launch Moon Cat $MCAT The cosmic cat"));
  assert.equal(launchCmd.kind, "launch");
  if (launchCmd.kind === "launch") {
    assert.equal(launchCmd.name, "Moon Cat");
    assert.equal(launchCmd.symbol, "MCAT");
    assert.equal(launchCmd.description, "The cosmic cat");
  }

  const btnConfirm = parseWhatsAppCommand({
    messageId: "m2",
    from: "61412345678",
    kind: "button",
    buttonId: "launch_confirm:abc123",
  });
  assert.deepEqual(btnConfirm, { kind: "launch_confirm", actionId: "abc123" });
});

// ── End-to-end stateful bot flows (offline mock deps) ────────────────────────

function makeMockEnv() {
  const users = new Map<string, WhatsAppUserRow>();
  const pending = new Map<string, WhatsAppPendingActionRow<Record<string, unknown>>>();
  const limits = new Map<string, number>();
  const processed = new Set<string>();
  const sent: Array<{ kind: "text" | "buttons"; to: string; body: string; buttons?: WhatsAppReplyButton[] }> = [];
  let tokenSeq = 1;
  let actionSeq = 1;
  let launchCalls = 0;

  const deps: WhatsAppBotDeps = {
    getUser: async (phone) => users.get(phone) ?? null,
    upsertUser: async (phone, patch) => {
      const prev = users.get(phone);
      users.set(phone, {
        phone,
        walletAddress: patch.walletAddress !== undefined ? patch.walletAddress : (prev?.walletAddress ?? null),
        profileName: patch.profileName !== undefined ? patch.profileName : (prev?.profileName ?? null),
        network: patch.network ?? prev?.network ?? "mainnet",
        linkedAt: patch.walletAddress ? Date.now() : (prev?.linkedAt ?? null),
        updatedAt: Date.now(),
      });
    },
    unlinkWallet: async (phone) => {
      const prev = users.get(phone);
      if (prev) users.set(phone, { ...prev, walletAddress: null, linkedAt: null });
    },
    createLinkToken: async () => `tok_${tokenSeq++}`,
    createPendingAction: async (phone, kind, payload) => {
      const id = `act_${actionSeq++}`;
      pending.set(id, { id, phone, kind, payload, expiresAt: Date.now() + 600_000, consumedAt: null });
      return id;
    },
    consumePendingAction: async <T = Record<string, unknown>>(id: string, phone: string) => {
      const row = pending.get(id);
      if (!row || row.phone !== phone || row.consumedAt !== null) return null;
      row.consumedAt = Date.now();
      return row as WhatsAppPendingActionRow<T>;
    },
    checkLaunchLimit: async (phone, maxPerDay = WHATSAPP_MAX_LAUNCHES_PER_DAY) => {
      const dayKey = "2026-12-23";
      const key = `${phone}:${dayKey}`;
      const cur = limits.get(key) ?? 0;
      if (cur >= maxPerDay) {
        return { allowed: false, count: cur, remaining: 0, limit: maxPerDay, dayKey };
      }
      limits.set(key, cur + 1);
      return { allowed: true, count: cur + 1, remaining: maxPerDay - (cur + 1), limit: maxPerDay, dayKey };
    },
    refundLaunchLimit: async (phone, dayKey) => {
      const key = `${phone}:${dayKey}`;
      const cur = limits.get(key) ?? 0;
      limits.set(key, Math.max(0, cur - 1));
    },
    fetchBalances: async () => ({
      sol: 12.3456,
      usdc: 2500.5,
      otherTokens: [{ mint: sampleAddr, symbol: "BONK", uiAmount: 1500000 }],
    }),
    executeLaunch: async () => {
      launchCalls++;
      const mint = Keypair.generate().publicKey.toBase58();
      const pool = Keypair.generate().publicKey.toBase58();
      return {
        ok: true,
        mint,
        pool,
        signature: "5sigMockV1Tx",
        tokenUrl: `https://sol.new/token/${mint}`,
        meteoraUrl: `https://app.meteora.ag/dbc/${pool}`,
      };
    },
    sendText: async (to, body) => {
      sent.push({ kind: "text", to, body });
      return { ok: true, status: 200 };
    },
    sendButtons: async (to, body, buttons) => {
      sent.push({ kind: "buttons", to, body, buttons });
      return { ok: true, status: 200 };
    },
  };

  return {
    deps,
    sent,
    processed,
    getLaunchCalls: () => launchCalls,
    markProcessed: (id: string) => {
      if (processed.has(id)) return false;
      processed.add(id);
      return true;
    },
  };
}

test("menu, wallet link, live balances with comma formatting, receive, send, gift, claim", async () => {
  const env = makeMockEnv();

  // 1. Menu returns 3 interactive buttons
  const menu = await handleWhatsAppMessage(textMsg("menu", "m1"), env.deps);
  assert.equal(menu.type, "buttons");
  if (menu.type === "buttons") assert.equal(menu.buttons.length, 3);

  // 2. Unlinked wallet sends 15-min link URL
  const unlinked = await handleWhatsAppMessage(textMsg("wallet", "m2"), env.deps);
  assert.equal(unlinked.type, "text");
  assert.match(unlinked.body, /https:\/\/sol\.new\/whatsapp\?link=tok_1/);

  // 3. Watch-only link <addr> binds wallet
  const linked = await handleWhatsAppMessage(textMsg(`link ${sampleAddr}`, "m3"), env.deps);
  assert.equal(linked.type, "buttons");
  assert.match(linked.body, /Watch-only wallet linked/);

  // 4. Linked wallet returns balances with thousands commas
  const bal = await handleWhatsAppMessage(textMsg("balance", "m4"), env.deps);
  assert.equal(bal.type, "buttons");
  assert.match(bal.body, /12\.3456/);
  assert.match(bal.body, /2,500\.5/);
  assert.match(bal.body, /1,500,000/);

  // 5. Receive returns address + pay link
  const recv = await handleWhatsAppMessage(textMsg("receive", "m5"), env.deps);
  assert.equal(recv.type, "text");
  assert.ok(recv.body.includes(sampleAddr));
  assert.match(recv.body, /https:\/\/sol\.new\/pay\?to=/);

  // 6. Send generates pre-filled /wallet/send link
  const send = await handleWhatsAppMessage(textMsg(`send 1500 USDC to ${sampleAddr}`, "m6"), env.deps);
  assert.equal(send.type, "text");
  assert.match(send.body, /1,500 USDC/);
  assert.match(send.body, /https:\/\/sol\.new\/wallet\/send\?/);

  // 7. Gift generates pre-filled /gift link
  const gift = await handleWhatsAppMessage(textMsg("gift 0.25 SOL", "m7"), env.deps);
  assert.equal(gift.type, "text");
  assert.match(gift.body, /https:\/\/sol\.new\/gift\?amount=0\.25&token=SOL/);

  // 8. Claim returns /claim link
  const claim = await handleWhatsAppMessage(textMsg("claim", "m8"), env.deps);
  assert.equal(claim.type, "text");
  assert.match(claim.body, /https:\/\/sol\.new\/claim/);
});

test("token launch preview, confirm, cancel, image mediaId, deduplication, and 2/day rate limit", async () => {
  const env = makeMockEnv();

  // Deduplication check
  assert.equal(env.markProcessed("wamid.dup"), true);
  assert.equal(env.markProcessed("wamid.dup"), false);

  // Launch #1 with attached WhatsApp image
  const preview1 = await handleWhatsAppMessage(
    {
      messageId: "m10",
      from: "61412345678",
      kind: "image",
      mediaId: "media_img_1",
      mimeType: "image/png",
      caption: "launch MoonCat $MCAT Cosmic cat",
    },
    env.deps,
  );
  assert.equal(preview1.type, "buttons");
  assert.match(preview1.body, /Attached image/);
  assert.match(preview1.body, /\$MCAT/);
  const confirmId1 = preview1.type === "buttons" ? preview1.buttons[0].id : "";
  assert.match(confirmId1, /^launch_confirm:act_1$/);

  // Confirm #1
  const live1 = await handleWhatsAppMessage(
    { messageId: "m11", from: "61412345678", kind: "button", buttonId: confirmId1 },
    env.deps,
  );
  assert.equal(live1.type, "text");
  assert.match(live1.body, /\$MCAT\* is LIVE on Solana/);
  assert.match(live1.body, /https:\/\/sol\.new\/token\//);
  assert.match(live1.body, /https:\/\/app\.meteora\.ag\/dbc\//);
  assert.equal(env.getLaunchCalls(), 1);

  // Replaying the same confirm button does not double-launch
  const replay = await handleWhatsAppMessage(
    { messageId: "m12", from: "61412345678", kind: "button", buttonId: confirmId1 },
    env.deps,
  );
  assert.match(replay.body, /expired or was already used/);
  assert.equal(env.getLaunchCalls(), 1);

  // Launch #2 succeeds (2/2 daily limit)
  const preview2 = await handleWhatsAppMessage(textMsg("launch SecondCoin SEC", "m13"), env.deps);
  const confirmId2 = preview2.type === "buttons" ? preview2.buttons[0].id : "";
  const live2 = await handleWhatsAppMessage(
    { messageId: "m14", from: "61412345678", kind: "button", buttonId: confirmId2 },
    env.deps,
  );
  assert.match(live2.body, /\$SEC\* is LIVE on Solana/);
  assert.equal(env.getLaunchCalls(), 2);

  // Launch #3 hits daily rate limit (max 2/day UTC)
  const preview3 = await handleWhatsAppMessage(textMsg("launch ThirdCoin TRD", "m15"), env.deps);
  const confirmId3 = preview3.type === "buttons" ? preview3.buttons[0].id : "";
  const blocked3 = await handleWhatsAppMessage(
    { messageId: "m16", from: "61412345678", kind: "button", buttonId: confirmId3 },
    env.deps,
  );
  assert.match(blocked3.body, /2 launches\/day UTC/);
  assert.match(blocked3.body, /https:\/\/sol\.new\/create\?mode=curve/);
  assert.equal(env.getLaunchCalls(), 2);

  // Cancel flow works cleanly
  const previewCancel = await handleWhatsAppMessage(textMsg("launch CancelMe CNCL", "m17"), env.deps);
  const cancelId = previewCancel.type === "buttons" ? previewCancel.buttons[1].id : "";
  const cancelled = await handleWhatsAppMessage(
    { messageId: "m18", from: "61412345678", kind: "button", buttonId: cancelId },
    env.deps,
  );
  assert.match(cancelled.body, /Token launch cancelled/);
});
