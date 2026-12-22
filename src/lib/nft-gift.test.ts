import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  METAPLEX_AUTH_RULES_PROGRAM_ID,
  BUBBLEGUM_TRANSFER_DISCRIMINATOR,
  CNFT_GIFT_FUND_LAMPORTS,
  CORE_GIFT_FUND_LAMPORTS,
  CORE_TRANSFER_V1_DISCRIMINATOR,
  METAPLEX_BUBBLEGUM_PROGRAM_ID,
  METAPLEX_CORE_PROGRAM_ID,
  METAPLEX_TOKEN_METADATA_PROGRAM_ID,
  SPL_ACCOUNT_COMPRESSION_PROGRAM_ID,
  SPL_NOOP_PROGRAM_ID,
  buildCnftTransferInstruction,
  buildCoreTransferV1Instruction,
  findBubblegumTreeConfigPda,
  isCnftDasAsset,
  isCoreDasAsset,
  parseCoreAssetAccount,
  parseMerkleTreeCanopyDepth,
  truncateProofByCanopy,
  type CnftTransferProof,
  PNFT_GIFT_FUND_LAMPORTS,
  PNFT_SWEEP_RENT_RESERVE_LAMPORTS,
  SPL_NFT_GIFT_FUND_LAMPORTS,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  TOKEN_STANDARD_PROGRAMMABLE_NON_FUNGIBLE,
  buildPnftTransferV1Instruction,
  classifyGiftNftKind,
  findMasterEditionPda,
  findMetadataPda,
  findTokenRecordPda,
  giftFundLamportsForAsset,
  isNftTokenHolding,
  nftKindBadgeLabel,
  parseMetaplexMetadataAccount,
  sanitizeNftImageUrl,
  looksLikeImageUrl,
  parseToken2022EmbeddedMetadata,
  unionRpcAndDasGiftNfts,
  type DasGiftCandidate,
} from "@/lib/nft-gift";
import { giftNftRpcEndpoints, listOwnerTokenNftsWithFallback } from "@/lib/gift-nft-server";
import { devnetRpcUrls } from "@/lib/rpc-server";
import {
  SPL_GIFT_FUND_LAMPORTS,
  buildCnftGiftInstructions,
  buildCoreGiftInstructions,
  buildGiftFundingInstructions,
  giftAmountToBase,
} from "@/lib/gift-link";
import {
  buildXGiftFundingV1Tx,
  buildXGiftSweepV1Tx,
  xGiftClaimMemo,
} from "@/lib/x-gifts";
import { SOLANA_V1_VERSION_BYTE, parseV1Transaction } from "@/lib/solana-v1-tx";

const DUMMY_BLOCKHASH = Keypair.generate().publicKey.toBase58();

/** Helper: manually encode a Metaplex MetadataV1 Borsh buffer for testing. */
function encodeMetadataV1(opts: {
  name: string;
  symbol: string;
  uri: string;
  tokenStandard?: number | null;
  collectionMint?: PublicKey | null;
  ruleSet?: PublicKey | null;
  withCreators?: boolean;
}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const pushU8 = (v: number) => chunks.push(Uint8Array.from([v]));
  const pushU16 = (v: number) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v, 0);
    chunks.push(b);
  };
  const pushU32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v, 0);
    chunks.push(b);
  };
  const pushStr = (s: string) => {
    const raw = Buffer.from(s, "utf8");
    pushU32(raw.length);
    chunks.push(raw);
  };

  pushU8(4); // Key.MetadataV1
  chunks.push(Keypair.generate().publicKey.toBuffer()); // updateAuthority
  chunks.push(Keypair.generate().publicKey.toBuffer()); // mint
  pushStr(opts.name);
  pushStr(opts.symbol);
  pushStr(opts.uri);
  pushU16(500); // sellerFeeBasisPoints

  if (opts.withCreators) {
    pushU8(1); // Some
    pushU32(1); // 1 creator
    chunks.push(Keypair.generate().publicKey.toBuffer());
    pushU8(1); // verified
    pushU8(100); // share
  } else {
    pushU8(0); // None
  }

  pushU8(1); // primarySaleHappened
  pushU8(1); // isMutable
  pushU8(1); // editionNonce: Some(254)
  pushU8(254);

  if (opts.tokenStandard != null) {
    pushU8(1);
    pushU8(opts.tokenStandard);
  } else {
    pushU8(0);
  }

  if (opts.collectionMint) {
    pushU8(1);
    pushU8(1); // verified
    chunks.push(opts.collectionMint.toBuffer());
  } else {
    pushU8(0);
  }

  pushU8(0); // uses: None
  pushU8(0); // collectionDetails: None

  if (opts.ruleSet !== undefined) {
    pushU8(1); // programmableConfig: Some
    pushU8(0); // V1
    if (opts.ruleSet) {
      pushU8(1); // ruleSet: Some
      chunks.push(opts.ruleSet.toBuffer());
    } else {
      pushU8(0); // ruleSet: None
    }
  } else {
    pushU8(0);
  }

  return Buffer.concat(chunks);
}

describe("nft-gift detection & helpers", () => {
  it("identifies NFT holdings (decimals === 0, amount === 1) vs fungible tokens", () => {
    assert.equal(isNftTokenHolding({ decimals: 0, amount: 1 }), true);
    assert.equal(isNftTokenHolding({ decimals: 0, amount: "1" }), true);
    assert.equal(isNftTokenHolding({ decimals: 0, amount: BigInt(1) }), true);
    // Fungible / multi-edition / decimal tokens are not 1-of-1 NFTs
    assert.equal(isNftTokenHolding({ decimals: 0, amount: 2 }), false);
    assert.equal(isNftTokenHolding({ decimals: 0, amount: 0 }), false);
    assert.equal(isNftTokenHolding({ decimals: 6, amount: 1 }), false);
    assert.equal(isNftTokenHolding({ decimals: 9, amount: BigInt(1_000_000_000) }), false);
  });

  it("serializes NFT gift amount = 1 with decimals = 0 without float scaling bugs", () => {
    const mint = Keypair.generate().publicKey.toBase58();
    assert.equal(giftAmountToBase(1, mint, 0), 1);
  });

  it("classifies SPL, Token-2022, and pNFT kinds and badges", () => {
    assert.equal(
      classifyGiftNftKind({ isPnft: false, programId: TOKEN_PROGRAM_ID.toBase58() }),
      "spl",
    );
    assert.equal(
      classifyGiftNftKind({ isPnft: false, programId: TOKEN_2022_PROGRAM_ID.toBase58() }),
      "token-2022",
    );
    assert.equal(
      classifyGiftNftKind({ isPnft: true, programId: TOKEN_PROGRAM_ID.toBase58() }),
      "pnft",
    );
    assert.equal(nftKindBadgeLabel("spl"), "NFT");
    assert.equal(nftKindBadgeLabel("token-2022"), "Token-2022");
    assert.equal(nftKindBadgeLabel("pnft"), "pNFT");
  });

  it("sanitizes NFT image URLs safely", () => {
    assert.equal(
      sanitizeNftImageUrl("https://cdn.example.com/nft.png"),
      "https://cdn.example.com/nft.png",
    );
    assert.equal(
      sanitizeNftImageUrl("ipfs://QmTestCid123/image.png"),
      "https://ipfs.io/ipfs/QmTestCid123/image.png",
    );
    assert.equal(
      sanitizeNftImageUrl("ar://TxIdAbc123"),
      "https://arweave.net/TxIdAbc123",
    );
    assert.equal(sanitizeNftImageUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeNftImageUrl("data:image/svg+xml,<svg/>"), null);
    assert.equal(sanitizeNftImageUrl(""), null);
  });

  it("computes rent buffer sizing for SOL, SPL NFT, and pNFT", () => {
    assert.equal(giftFundLamportsForAsset({ isNativeSol: true }), 5_000);
    assert.equal(giftFundLamportsForAsset({ isPnft: false }), SPL_NFT_GIFT_FUND_LAMPORTS);
    assert.equal(giftFundLamportsForAsset({ isPnft: true }), PNFT_GIFT_FUND_LAMPORTS);
    assert.ok(PNFT_GIFT_FUND_LAMPORTS > SPL_GIFT_FUND_LAMPORTS);
    assert.ok(PNFT_GIFT_FUND_LAMPORTS > PNFT_SWEEP_RENT_RESERVE_LAMPORTS * 3);
  });
});

describe("Metaplex Metadata Borsh parser", () => {
  it("parses a ProgrammableNonFungible metadata account with ruleSet", () => {
    const colMint = Keypair.generate().publicKey;
    const ruleSet = Keypair.generate().publicKey;
    const buf = encodeMetadataV1({
      name: "Mad Lads #1234\0\0\0",
      symbol: "MAD\0\0",
      uri: "https://madlads.s3.us-west-2.amazonaws.com/json/1234.json\0",
      tokenStandard: TOKEN_STANDARD_PROGRAMMABLE_NON_FUNGIBLE,
      collectionMint: colMint,
      ruleSet,
      withCreators: true,
    });

    const parsed = parseMetaplexMetadataAccount(buf);
    assert.ok(parsed);
    assert.equal(parsed.name, "Mad Lads #1234");
    assert.equal(parsed.symbol, "MAD");
    assert.equal(parsed.uri, "https://madlads.s3.us-west-2.amazonaws.com/json/1234.json");
    assert.equal(parsed.tokenStandard, 4);
    assert.equal(parsed.isPnft, true);
    assert.equal(parsed.collectionMint, colMint.toBase58());
    assert.equal(parsed.ruleSet, ruleSet.toBase58());
  });

  it("parses a standard NonFungible metadata account (isPnft = false)", () => {
    const buf = encodeMetadataV1({
      name: "Standard NFT #1",
      symbol: "STD",
      uri: "https://example.com/1.json",
      tokenStandard: 0,
      collectionMint: null,
      withCreators: false,
    });

    const parsed = parseMetaplexMetadataAccount(buf);
    assert.ok(parsed);
    assert.equal(parsed.isPnft, false);
    assert.equal(parsed.ruleSet, null);
    assert.equal(parsed.tokenStandard, 0);
  });

  it("returns null for non-MetadataV1 or truncated buffers", () => {
    assert.equal(parseMetaplexMetadataAccount(new Uint8Array([1, 2, 3])), null);
    const badKey = encodeMetadataV1({ name: "X", symbol: "X", uri: "https://x" });
    badKey[0] = 0;
    assert.equal(parseMetaplexMetadataAccount(badKey), null);
  });
});

describe("pNFT transferV1 instruction & gift builders", () => {
  it("builds transferV1 with exact 17 accounts and 11-byte data (without ruleSet)", () => {
    const mint = Keypair.generate().publicKey;
    const sourceOwner = Keypair.generate().publicKey;
    const destOwner = Keypair.generate().publicKey;
    const payer = Keypair.generate().publicKey;

    const ix = buildPnftTransferV1Instruction({
      mint,
      sourceOwner,
      destinationOwner: destOwner,
      payer,
    });

    assert.equal(ix.programId.toBase58(), METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBase58());
    assert.equal(ix.keys.length, 17);
    assert.equal(ix.data.length, 11);
    assert.equal(ix.data[0], 49); // discriminator
    assert.equal(ix.data[1], 0); // transferV1Discriminator
    assert.equal(ix.data.readBigUInt64LE(2), BigInt(1));
    assert.equal(ix.data[10], 0); // authorizationData = None

    const expectedSrcAta = getAssociatedTokenAddressSync(mint, sourceOwner, false, TOKEN_PROGRAM_ID);
    const expectedDestAta = getAssociatedTokenAddressSync(mint, destOwner, false, TOKEN_PROGRAM_ID);

    assert.equal(ix.keys[0]!.pubkey.toBase58(), expectedSrcAta.toBase58());
    assert.equal(ix.keys[0]!.isWritable, true);
    assert.equal(ix.keys[1]!.pubkey.toBase58(), sourceOwner.toBase58());
    assert.equal(ix.keys[2]!.pubkey.toBase58(), expectedDestAta.toBase58());
    assert.equal(ix.keys[2]!.isWritable, true);
    assert.equal(ix.keys[3]!.pubkey.toBase58(), destOwner.toBase58());
    assert.equal(ix.keys[4]!.pubkey.toBase58(), mint.toBase58());
    assert.equal(ix.keys[5]!.pubkey.toBase58(), findMetadataPda(mint).toBase58());
    assert.equal(ix.keys[5]!.isWritable, true);
    assert.equal(ix.keys[6]!.pubkey.toBase58(), findMasterEditionPda(mint).toBase58());
    assert.equal(ix.keys[7]!.pubkey.toBase58(), findTokenRecordPda(mint, expectedSrcAta).toBase58());
    assert.equal(ix.keys[8]!.pubkey.toBase58(), findTokenRecordPda(mint, expectedDestAta).toBase58());
    assert.equal(ix.keys[9]!.pubkey.toBase58(), sourceOwner.toBase58());
    assert.equal(ix.keys[9]!.isSigner, true);
    assert.equal(ix.keys[10]!.pubkey.toBase58(), payer.toBase58());
    assert.equal(ix.keys[10]!.isSigner, true);
    assert.equal(ix.keys[10]!.isWritable, true);
    assert.equal(ix.keys[11]!.pubkey.toBase58(), SystemProgram.programId.toBase58());
    assert.equal(ix.keys[12]!.pubkey.toBase58(), SYSVAR_INSTRUCTIONS_PUBKEY.toBase58());
    assert.equal(ix.keys[13]!.pubkey.toBase58(), TOKEN_PROGRAM_ID.toBase58());
    assert.equal(ix.keys[14]!.pubkey.toBase58(), ASSOCIATED_TOKEN_PROGRAM_ID.toBase58());
    // Omitted optional accounts default to METAPLEX_TOKEN_METADATA_PROGRAM_ID
    assert.equal(ix.keys[15]!.pubkey.toBase58(), METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBase58());
    assert.equal(ix.keys[16]!.pubkey.toBase58(), METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBase58());
  });

  it("includes authorizationRulesProgram and ruleSet when ruleSet is provided", () => {
    const mint = Keypair.generate().publicKey;
    const sourceOwner = Keypair.generate().publicKey;
    const destOwner = Keypair.generate().publicKey;
    const ruleSet = Keypair.generate().publicKey;

    const ix = buildPnftTransferV1Instruction({
      mint,
      sourceOwner,
      destinationOwner: destOwner,
      payer: sourceOwner,
      ruleSet,
    });

    assert.equal(ix.keys[15]!.pubkey.toBase58(), METAPLEX_AUTH_RULES_PROGRAM_ID.toBase58());
    assert.equal(ix.keys[16]!.pubkey.toBase58(), ruleSet.toBase58());
  });

  it("buildGiftFundingInstructions routes SPL NFT, Token-2022 NFT, and pNFT properly", () => {
    const sender = Keypair.generate().publicKey;
    const gift = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const ruleSet = Keypair.generate().publicKey.toBase58();

    // Standard SPL NFT: ATA create + TransferChecked + SystemProgram transfer (SPL_GIFT_FUND_LAMPORTS)
    const splIxs = buildGiftFundingInstructions(sender, gift, BigInt(1), mint.toBase58(), "mainnet", {
      decimals: 0,
      programId: TOKEN_PROGRAM_ID.toBase58(),
    });
    assert.equal(splIxs.length, 3);
    assert.equal(splIxs[1]!.programId.toBase58(), TOKEN_PROGRAM_ID.toBase58());

    // Token-2022 NFT
    const t22Ixs = buildGiftFundingInstructions(sender, gift, BigInt(1), mint.toBase58(), "mainnet", {
      decimals: 0,
      programId: TOKEN_2022_PROGRAM_ID.toBase58(),
    });
    assert.equal(t22Ixs.length, 3);
    assert.equal(t22Ixs[1]!.programId.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58());

    // pNFT: transferV1 + SystemProgram transfer (PNFT_GIFT_FUND_LAMPORTS)
    const pnftIxs = buildGiftFundingInstructions(sender, gift, BigInt(1), mint.toBase58(), "mainnet", {
      decimals: 0,
      programId: TOKEN_PROGRAM_ID.toBase58(),
      isPnft: true,
      ruleSet,
    });
    assert.equal(pnftIxs.length, 2);
    assert.equal(pnftIxs[0]!.programId.toBase58(), METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBase58());
    assert.equal(pnftIxs[0]!.keys[16]!.pubkey.toBase58(), ruleSet);
    assert.equal(pnftIxs[1]!.programId.toBase58(), SystemProgram.programId.toBase58());
    // SystemProgram.transfer data: u32(2) + u64(lamports)
    assert.equal(pnftIxs[1]!.data.readBigUInt64LE(4), BigInt(PNFT_GIFT_FUND_LAMPORTS));
  });

  it("builds Solana v1 funding and sweep transactions for pNFT X gifts", () => {
    const sender = Keypair.generate();
    const gift = Keypair.generate();
    const dest = Keypair.generate().publicKey;
    const feePayer = Keypair.generate();
    const mint = Keypair.generate().publicKey;

    const fundV1 = buildXGiftFundingV1Tx({
      giftId: "nft1234567",
      recipientHandle: "alice",
      sender: sender.publicKey,
      giftPubkey: gift.publicKey,
      amountBase: BigInt(1),
      token: mint.toBase58(),
      network: "mainnet",
      decimals: 0,
      programId: TOKEN_PROGRAM_ID.toBase58(),
      isPnft: true,
      recentBlockhash: DUMMY_BLOCKHASH,
    });
    assert.equal(fundV1.raw[0], SOLANA_V1_VERSION_BYTE);
    const parsedFund = parseV1Transaction(fundV1.raw);
    assert.ok(parsedFund.accountKeys.includes(METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBase58()));

    const sweepV1 = buildXGiftSweepV1Tx({
      giftKeypair: gift,
      destination: dest,
      lamports: PNFT_GIFT_FUND_LAMPORTS,
      tokens: [
        {
          mint: mint.toBase58(),
          amount: BigInt(1),
          decimals: 0,
          programId: TOKEN_PROGRAM_ID.toBase58(),
          isPnft: true,
          ruleSet: null,
        },
      ],
      memo: xGiftClaimMemo("nft1234567", "alice"),
      recentBlockhash: DUMMY_BLOCKHASH,
      feePayerKeypair: feePayer,
    });
    assert.equal(sweepV1.raw[0], SOLANA_V1_VERSION_BYTE);
    const parsedSweep = parseV1Transaction(sweepV1.raw);
    assert.ok(parsedSweep.accountKeys.includes(METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBase58()));
    // transferV1 + closeAccount + SystemProgram.transfer (remaining SOL) + Memo = 4 instructions
    assert.equal(parsedSweep.instructions.length, 4);
  });
});

describe("Token-2022 embedded metadata + DAS union fallback", () => {
  it("extracts name/symbol/uri from the Token-2022 tokenMetadata extension", () => {
    const exts = [
      { extension: "metadataPointer", state: { authority: null, metadataAddress: "x" } },
      { extension: "mintCloseAuthority", state: { closeAuthority: "x" } },
      {
        extension: "tokenMetadata",
        state: {
          additionalMetadata: [],
          mint: "DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP",
          name: "Meteora Position NFT",
          symbol: "MPN",
          uri: "https://raw.githubusercontent.com/MeteoraAg/token-metadata/main/meteora_position_nft.png",
        },
      },
    ];
    const m = parseToken2022EmbeddedMetadata(exts);
    assert.ok(m);
    assert.equal(m!.name, "Meteora Position NFT");
    assert.equal(m!.symbol, "MPN");
    assert.equal(
      m!.uri,
      "https://raw.githubusercontent.com/MeteoraAg/token-metadata/main/meteora_position_nft.png",
    );
    assert.equal(parseToken2022EmbeddedMetadata(null), null);
    assert.equal(parseToken2022EmbeddedMetadata([{ extension: "transferFeeConfig", state: {} }]), null);
    assert.ok(looksLikeImageUrl(m!.uri));
    assert.ok(!looksLikeImageUrl("https://example.com/meta.json"));
  });

  it("unions DAS NFTs and classifies Core & cNFTs as giftable (unsupportedCount = 0)", () => {
    const rpc = new Map<string, { programId: string; isFrozen: boolean }>();
    const das: DasGiftCandidate[] = [
      { mint: "DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP", name: "Meteora Position NFT", interface: "V1_NFT", compressed: false },
      { mint: "oeqodPKcS6tDnWPj7JNkFesLhegr4cYhFLB3tvrvwsk", name: "Meteora Position NFT", interface: "V1_NFT", compressed: false },
      { mint: "34enoNrtWC5QZBJtSQNdcR1NfkCGaH45cYJvEo1D1w3w", name: "Rekees #5362", interface: "MplCoreAsset", compressed: false },
      { mint: "Compressed111111111111111111111111111111111", interface: "V1_NFT", compressed: true },
    ];
    const u = unionRpcAndDasGiftNfts(rpc, das);
    assert.deepEqual(u.mints.sort(), [
      "DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP",
      "oeqodPKcS6tDnWPj7JNkFesLhegr4cYhFLB3tvrvwsk",
    ]);
    assert.equal(u.dasOnly.size, 2);
    assert.equal(u.coreAssets.length, 1);
    assert.equal(u.coreAssets[0]!.mint, "34enoNrtWC5QZBJtSQNdcR1NfkCGaH45cYJvEo1D1w3w");
    assert.equal(u.cnftAssets.length, 1);
    assert.equal(u.cnftAssets[0]!.mint, "Compressed111111111111111111111111111111111");
    assert.equal(u.unsupportedCount, 0);
  });

  it("does not duplicate mints already found via RPC", () => {
    const rpc = new Map([["DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP", { programId: TOKEN_2022_PROGRAM_ID.toBase58(), isFrozen: false }]]);
    const u = unionRpcAndDasGiftNfts(rpc, [
      { mint: "DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP", interface: "V1_NFT" },
    ]);
    assert.equal(u.mints.length, 1);
    assert.equal(u.dasOnly.size, 0);
  });

  it("fails over to the next RPC when earlier endpoints are rate limited or blocked", async () => {
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("bad1")) return new Response("max usage reached", { status: 429 });
      if (url.includes("bad2")) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32602, message: "Request blocked" } }), { status: 200 });
      }
      const body = JSON.parse(String(init?.body)) as { params: [string, { programId: string }] };
      const isT22 = body.params[1].programId === TOKEN_2022_PROGRAM_ID.toBase58();
      const value = isT22
        ? ["DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP", "oeqodPKcS6tDnWPj7JNkFesLhegr4cYhFLB3tvrvwsk"].map((mint) => ({
            account: { data: { parsed: { info: { mint, state: "initialized", tokenAmount: { amount: "1", decimals: 0 } } } } },
          }))
        : [{ account: { data: { parsed: { info: { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", state: "initialized", tokenAmount: { amount: "5", decimals: 6 } } } } } }];
      return new Response(JSON.stringify({ jsonrpc: "2.0", result: { value } }), { status: 200 });
    }) as typeof fetch;
    try {
      const r = await listOwnerTokenNftsWithFallback("mainnet", "GX8vtKe7gHwohAGmUd8oQ7VyEsLjhES5yHN3qVzwmF3c", {
        endpoints: ["https://bad1.example", "https://bad2.example", "https://good.example"],
      });
      assert.equal(r.rpcOk, true);
      assert.deepEqual(Array.from(r.map.keys()).sort(), [
        "DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP",
        "oeqodPKcS6tDnWPj7JNkFesLhegr4cYhFLB3tvrvwsk",
      ]);
      assert.equal(r.map.get("DqfYSzDtNJ2B5Jry3JHRZSnxjgxeJtLdNepGmcon4btP")!.programId, TOKEN_2022_PROGRAM_ID.toBase58());

      const allBad = await listOwnerTokenNftsWithFallback("mainnet", "GX8vtKe7gHwohAGmUd8oQ7VyEsLjhES5yHN3qVzwmF3c", {
        endpoints: ["https://bad1.example", "https://bad2.example"],
      });
      assert.equal(allBad.rpcOk, false);
      assert.equal(allBad.map.size, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("devnet RPC endpoints", () => {
  const KEYS = ["HELIUS_API_KEY", "HELIUS_RPC_URL", "SOLANA_RPC_URL", "DEVNET_RPC"] as const;
  const saved: Record<string, string | undefined> = {};
  const PUBLIC = "https://api.devnet.solana.com";

  function withEnv(env: Partial<Record<(typeof KEYS)[number], string>>, fn: () => void) {
    for (const k of KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    for (const [k, v] of Object.entries(env)) process.env[k] = v;
    try {
      fn();
    } finally {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  }

  it("includes Helius devnet when HELIUS_API_KEY is a bare key", () => {
    withEnv({ HELIUS_API_KEY: "test-key-123" }, () => {
      const urls = devnetRpcUrls();
      const i = urls.findIndex((u) => u.startsWith("https://devnet.helius-rpc.com/?api-key=test-key-123"));
      assert.ok(i >= 0, urls.join(","));
      assert.ok(i < urls.indexOf(PUBLIC));
      assert.equal(urls[urls.length - 1], PUBLIC);
    });
  });

  it("derives the Helius devnet key from a Helius mainnet RPC URL", () => {
    withEnv({ HELIUS_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=derived-key" }, () => {
      const urls = devnetRpcUrls();
      const i = urls.indexOf("https://devnet.helius-rpc.com/?api-key=derived-key");
      assert.ok(i >= 0, urls.join(","));
      assert.ok(i < urls.indexOf(PUBLIC));
    });
    withEnv({ SOLANA_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=sol-key" }, () => {
      assert.ok(devnetRpcUrls().includes("https://devnet.helius-rpc.com/?api-key=sol-key"));
    });
  });

  it("never sends a named Helius mainnet host as an api-key, and keeps public devnet fallbacks before api.devnet", () => {
    withEnv({ HELIUS_API_KEY: "https://cassandra-bq5oqs-fast-mainnet.helius-rpc.com" }, () => {
      const urls = devnetRpcUrls();
      assert.ok(!urls.some((u) => u.includes("devnet.helius-rpc.com")), urls.join(","));
      assert.ok(urls.includes("https://devnet.rpcpool.com"));
      assert.ok(urls.indexOf("https://devnet.rpcpool.com") < urls.indexOf(PUBLIC));
      assert.equal(urls[urls.length - 1], PUBLIC);
    });
  });

  it("gift NFT devnet pool reaches the public devnet fallbacks", () => {
    withEnv({}, () => {
      const urls = giftNftRpcEndpoints("devnet");
      assert.ok(urls.includes("https://devnet.rpcpool.com"));
      assert.equal(urls[urls.length - 1], PUBLIC);
    });
  });
});

describe("Metaplex Core AssetV1 parser & TransferV1 instruction", () => {
  function encodeCoreAssetV1(opts: {
    owner: PublicKey;
    uaType: 0 | 1 | 2;
    uaPubkey?: PublicKey;
    name: string;
    uri: string;
  }): Uint8Array {
    const nameBytes = Buffer.from(opts.name, "utf8");
    const uriBytes = Buffer.from(opts.uri, "utf8");
    const uaLen = opts.uaType === 0 ? 0 : 32;
    const buf = Buffer.alloc(1 + 32 + 1 + uaLen + 4 + nameBytes.length + 4 + uriBytes.length);
    let off = 0;
    buf[off++] = 1; // Key::AssetV1
    opts.owner.toBuffer().copy(buf, off);
    off += 32;
    buf[off++] = opts.uaType;
    if (opts.uaType !== 0) {
      (opts.uaPubkey ?? Keypair.generate().publicKey).toBuffer().copy(buf, off);
      off += 32;
    }
    buf.writeUInt32LE(nameBytes.length, off);
    off += 4;
    nameBytes.copy(buf, off);
    off += nameBytes.length;
    buf.writeUInt32LE(uriBytes.length, off);
    off += 4;
    uriBytes.copy(buf, off);
    return buf;
  }

  it("parses AssetV1 with Collection, Address, and None updateAuthority", () => {
    const owner = Keypair.generate().publicKey;
    const col = Keypair.generate().publicKey;

    const withCol = parseCoreAssetAccount(
      encodeCoreAssetV1({
        owner,
        uaType: 2,
        uaPubkey: col,
        name: "Rekees #5362",
        uri: "https://example.com/rekees.json",
      }),
    );
    assert.ok(withCol);
    assert.equal(withCol!.owner, owner.toBase58());
    assert.equal(withCol!.updateAuthorityType, "collection");
    assert.equal(withCol!.collectionAddress, col.toBase58());
    assert.equal(withCol!.name, "Rekees #5362");
    assert.equal(withCol!.uri, "https://example.com/rekees.json");

    const withAddr = parseCoreAssetAccount(
      encodeCoreAssetV1({
        owner,
        uaType: 1,
        uaPubkey: col,
        name: "Solo Core",
        uri: "https://example.com/solo.json",
      }),
    );
    assert.ok(withAddr);
    assert.equal(withAddr!.updateAuthorityType, "address");
    assert.equal(withAddr!.collectionAddress, null);

    const withNone = parseCoreAssetAccount(
      encodeCoreAssetV1({
        owner,
        uaType: 0,
        name: "Immutable Core",
        uri: "",
      }),
    );
    assert.ok(withNone);
    assert.equal(withNone!.updateAuthorityType, "none");
    assert.equal(withNone!.collectionAddress, null);

    // Reject non-AssetV1 discriminator
    const bad = encodeCoreAssetV1({ owner, uaType: 0, name: "Bad", uri: "" });
    bad[0] = 5; // CollectionV1, not AssetV1
    assert.equal(parseCoreAssetAccount(bad), null);
  });

  it("encodes Metaplex Core TransferV1 with discriminator 14, Option::None, and 7 accounts", () => {
    const asset = Keypair.generate().publicKey;
    const collection = Keypair.generate().publicKey;
    const payer = Keypair.generate().publicKey;
    const authority = Keypair.generate().publicKey;
    const newOwner = Keypair.generate().publicKey;

    const ixWithCol = buildCoreTransferV1Instruction({
      asset,
      collection,
      payer,
      authority,
      newOwner,
    });
    assert.equal(ixWithCol.programId.toBase58(), METAPLEX_CORE_PROGRAM_ID.toBase58());
    assert.deepEqual(Array.from(ixWithCol.data), [CORE_TRANSFER_V1_DISCRIMINATOR, 0]);
    assert.equal(ixWithCol.keys.length, 7);
    assert.equal(ixWithCol.keys[0]!.pubkey.toBase58(), asset.toBase58());
    assert.equal(ixWithCol.keys[0]!.isWritable, true);
    assert.equal(ixWithCol.keys[1]!.pubkey.toBase58(), collection.toBase58());
    assert.equal(ixWithCol.keys[1]!.isWritable, false);
    assert.equal(ixWithCol.keys[2]!.pubkey.toBase58(), payer.toBase58());
    assert.equal(ixWithCol.keys[2]!.isSigner, true);
    assert.equal(ixWithCol.keys[2]!.isWritable, true);
    assert.equal(ixWithCol.keys[3]!.pubkey.toBase58(), authority.toBase58());
    assert.equal(ixWithCol.keys[3]!.isSigner, true);
    assert.equal(ixWithCol.keys[4]!.pubkey.toBase58(), newOwner.toBase58());
    assert.equal(ixWithCol.keys[5]!.pubkey.toBase58(), SystemProgram.programId.toBase58());
    assert.equal(ixWithCol.keys[6]!.pubkey.toBase58(), METAPLEX_CORE_PROGRAM_ID.toBase58());

    // Without collection: slot 1 uses METAPLEX_CORE_PROGRAM_ID placeholder
    const ixNoCol = buildCoreTransferV1Instruction({
      asset,
      collection: null,
      payer,
      authority,
      newOwner,
    });
    assert.equal(ixNoCol.keys[1]!.pubkey.toBase58(), METAPLEX_CORE_PROGRAM_ID.toBase58());
  });

  it("classifies Core & cNFT kinds, badges, and fund lamports", () => {
    assert.equal(
      classifyGiftNftKind({ isPnft: false, programId: METAPLEX_CORE_PROGRAM_ID.toBase58() }),
      "core",
    );
    assert.equal(
      classifyGiftNftKind({ isPnft: false, programId: METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58() }),
      "cnft",
    );
    assert.equal(nftKindBadgeLabel("core"), "Core");
    assert.equal(nftKindBadgeLabel("cnft"), "cNFT");
    assert.equal(giftFundLamportsForAsset({ kind: "core" }), CORE_GIFT_FUND_LAMPORTS);
    assert.equal(giftFundLamportsForAsset({ kind: "cnft" }), CNFT_GIFT_FUND_LAMPORTS);
    assert.equal(isCoreDasAsset({ interface: "MplCoreAsset", compressed: false }), true);
    assert.equal(isCnftDasAsset({ interface: "V1_NFT", compressed: true }), true);
  });
});

describe("Bubblegum cNFT transfer instruction & canopy depth", () => {
  it("computes ConcurrentMerkleTree canopyDepth and truncates proofs", () => {
    const maxDepth = 14;
    const maxBufferSize = 64;
    const canopyDepth = 8;
    const headerSize = 56;
    const treeSize = 24 + (maxBufferSize + 1) * (32 * maxDepth + 40);
    const canopyNodes = (1 << (canopyDepth + 1)) - 2;
    const buf = Buffer.alloc(headerSize + treeSize + canopyNodes * 32);
    buf[0] = 1; // ConcurrentMerkleTree
    buf[1] = 0; // V1
    buf.writeUInt32LE(maxBufferSize, 2);
    buf.writeUInt32LE(maxDepth, 6);

    assert.equal(parseMerkleTreeCanopyDepth(buf), canopyDepth);

    const proof = Array.from({ length: 14 }, () => Keypair.generate().publicKey.toBase58());
    const trimmed = truncateProofByCanopy(proof, canopyDepth);
    assert.equal(trimmed.length, 6);
    assert.deepEqual(trimmed, proof.slice(0, 6));
  });

  it("encodes Bubblegum transfer instruction (116 B data + 8 fixed accounts + proof)", () => {
    const merkleTree = Keypair.generate().publicKey;
    const leafOwner = Keypair.generate().publicKey;
    const newLeafOwner = Keypair.generate().publicKey;
    const root = Keypair.generate().publicKey;
    const dataHash = Keypair.generate().publicKey;
    const creatorHash = Keypair.generate().publicKey;
    const proofNodes = Array.from({ length: 10 }, () => Keypair.generate().publicKey.toBase58());

    const ix = buildCnftTransferInstruction({
      merkleTree,
      leafOwner,
      newLeafOwner,
      root: root.toBase58(),
      dataHash: dataHash.toBase58(),
      creatorHash: creatorHash.toBase58(),
      nonce: 42,
      index: 42,
      proof: proofNodes,
      canopyDepth: 4,
    });

    assert.equal(ix.programId.toBase58(), METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58());
    assert.equal(ix.data.length, 116);
    assert.deepEqual(Array.from(ix.data.subarray(0, 8)), Array.from(BUBBLEGUM_TRANSFER_DISCRIMINATOR));
    assert.deepEqual(Array.from(ix.data.subarray(8, 40)), Array.from(root.toBytes()));
    assert.deepEqual(Array.from(ix.data.subarray(40, 72)), Array.from(dataHash.toBytes()));
    assert.deepEqual(Array.from(ix.data.subarray(72, 104)), Array.from(creatorHash.toBytes()));
    assert.equal(ix.data.readBigUInt64LE(104), BigInt(42));
    assert.equal(ix.data.readUInt32LE(112), 42);

    // 8 fixed accounts + 6 remaining proof accounts (10 - 4 canopy)
    assert.equal(ix.keys.length, 14);
    assert.equal(ix.keys[0]!.pubkey.toBase58(), findBubblegumTreeConfigPda(merkleTree).toBase58());
    assert.equal(ix.keys[1]!.pubkey.toBase58(), leafOwner.toBase58());
    assert.equal(ix.keys[1]!.isSigner, true);
    assert.equal(ix.keys[2]!.pubkey.toBase58(), leafOwner.toBase58());
    assert.equal(ix.keys[2]!.isSigner, true);
    assert.equal(ix.keys[3]!.pubkey.toBase58(), newLeafOwner.toBase58());
    assert.equal(ix.keys[4]!.pubkey.toBase58(), merkleTree.toBase58());
    assert.equal(ix.keys[4]!.isWritable, true);
    assert.equal(ix.keys[5]!.pubkey.toBase58(), SPL_NOOP_PROGRAM_ID.toBase58());
    assert.equal(ix.keys[6]!.pubkey.toBase58(), SPL_ACCOUNT_COMPRESSION_PROGRAM_ID.toBase58());
    assert.equal(ix.keys[7]!.pubkey.toBase58(), SystemProgram.programId.toBase58());
    for (let i = 0; i < 6; i++) {
      assert.equal(ix.keys[8 + i]!.pubkey.toBase58(), proofNodes[i]);
      assert.equal(ix.keys[8 + i]!.isSigner, false);
      assert.equal(ix.keys[8 + i]!.isWritable, false);
    }
  });
});

describe("Core & cNFT gift-link and X-gift Solana v1 transactions", () => {
  it("builds Core gift-link funding instructions and X-gift funding + sweep v1 txs", () => {
    const sender = Keypair.generate().publicKey;
    const giftKp = Keypair.generate();
    const dest = Keypair.generate().publicKey;
    const feePayer = Keypair.generate();
    const asset = Keypair.generate().publicKey;
    const collection = Keypair.generate().publicKey;

    const ixs = buildCoreGiftInstructions(sender, giftKp.publicKey, asset, collection.toBase58());
    assert.equal(ixs.length, 2);
    assert.equal(ixs[0]!.programId.toBase58(), METAPLEX_CORE_PROGRAM_ID.toBase58());
    assert.equal(ixs[1]!.programId.toBase58(), SystemProgram.programId.toBase58());

    const fundV1 = buildXGiftFundingV1Tx({
      giftId: "core123456",
      recipientHandle: "alice",
      sender,
      giftPubkey: giftKp.publicKey,
      amountBase: BigInt(1),
      token: asset.toBase58(),
      network: "mainnet",
      decimals: 0,
      programId: METAPLEX_CORE_PROGRAM_ID.toBase58(),
      nftKind: "core",
      collectionAddress: collection.toBase58(),
      recentBlockhash: DUMMY_BLOCKHASH,
    });
    assert.equal(fundV1.raw[0], SOLANA_V1_VERSION_BYTE);
    const parsedFund = parseV1Transaction(fundV1.raw);
    assert.ok(parsedFund.accountKeys.includes(METAPLEX_CORE_PROGRAM_ID.toBase58()));
    assert.equal(parsedFund.instructions.length, 3); // Core TransferV1 + SOL float + Memo

    const sweepV1 = buildXGiftSweepV1Tx({
      giftKeypair: giftKp,
      destination: dest,
      lamports: CORE_GIFT_FUND_LAMPORTS,
      tokens: [],
      coreAssets: [{ asset: asset.toBase58(), collectionAddress: collection.toBase58() }],
      memo: xGiftClaimMemo("core123456", "alice"),
      recentBlockhash: DUMMY_BLOCKHASH,
      feePayerKeypair: feePayer,
    });
    assert.equal(sweepV1.raw[0], SOLANA_V1_VERSION_BYTE);
    const parsedSweep = parseV1Transaction(sweepV1.raw);
    assert.ok(parsedSweep.accountKeys.includes(METAPLEX_CORE_PROGRAM_ID.toBase58()));
    assert.equal(parsedSweep.instructions.length, 3); // Core TransferV1 + SOL sweep + Memo
  });

  it("builds cNFT gift-link funding instructions and X-gift funding + sweep v1 txs (4,096 B)", () => {
    const sender = Keypair.generate().publicKey;
    const giftKp = Keypair.generate();
    const dest = Keypair.generate().publicKey;
    const feePayer = Keypair.generate();
    const assetId = Keypair.generate().publicKey.toBase58();
    const merkleTree = Keypair.generate().publicKey.toBase58();
    const proofNodes = Array.from({ length: 14 }, () => Keypair.generate().publicKey.toBase58());

    const fundProof: CnftTransferProof = {
      assetId,
      merkleTree,
      root: Keypair.generate().publicKey.toBase58(),
      dataHash: Keypair.generate().publicKey.toBase58(),
      creatorHash: Keypair.generate().publicKey.toBase58(),
      nonce: 7,
      index: 7,
      leafOwner: sender.toBase58(),
      leafDelegate: null,
      proof: proofNodes,
      canopyDepth: 0,
    };

    const ixs = buildCnftGiftInstructions(sender, giftKp.publicKey, fundProof);
    assert.equal(ixs.length, 2);
    assert.equal(ixs[0]!.programId.toBase58(), METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58());
    assert.equal(ixs[1]!.programId.toBase58(), SystemProgram.programId.toBase58());

    const fundV1 = buildXGiftFundingV1Tx({
      giftId: "cnft123456",
      recipientHandle: "bob",
      sender,
      giftPubkey: giftKp.publicKey,
      amountBase: BigInt(1),
      token: assetId,
      network: "mainnet",
      decimals: 0,
      programId: METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58(),
      nftKind: "cnft",
      cnftProof: fundProof,
      recentBlockhash: DUMMY_BLOCKHASH,
    });
    assert.equal(fundV1.raw[0], SOLANA_V1_VERSION_BYTE);
    const parsedFund = parseV1Transaction(fundV1.raw);
    assert.ok(parsedFund.accountKeys.includes(METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()));
    assert.equal(parsedFund.instructions.length, 3); // Bubblegum transfer + SOL float + Memo

    const sweepProof: CnftTransferProof = {
      ...fundProof,
      root: Keypair.generate().publicKey.toBase58(), // fresh root after fund tx!
      leafOwner: giftKp.publicKey.toBase58(),
    };
    const sweepV1 = buildXGiftSweepV1Tx({
      giftKeypair: giftKp,
      destination: dest,
      lamports: CNFT_GIFT_FUND_LAMPORTS,
      tokens: [],
      cnftAssets: [sweepProof],
      memo: xGiftClaimMemo("cnft123456", "bob"),
      recentBlockhash: DUMMY_BLOCKHASH,
      feePayerKeypair: feePayer,
    });
    assert.equal(sweepV1.raw[0], SOLANA_V1_VERSION_BYTE);
    const parsedSweep = parseV1Transaction(sweepV1.raw);
    assert.ok(parsedSweep.accountKeys.includes(METAPLEX_BUBBLEGUM_PROGRAM_ID.toBase58()));
    assert.equal(parsedSweep.instructions.length, 3); // Bubblegum transfer + SOL sweep + Memo
  });
});
