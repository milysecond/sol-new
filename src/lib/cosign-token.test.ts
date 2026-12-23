import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ComputeBudgetProgram,
  Keypair,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { PublicKey } from "@solana/web3.js";
import {
  CosignError,
  LIGHTHOUSE_PROGRAM_ID,
  MAX_V1_PRIORITY_FEE_LAMPORTS,
  cosignUserSignedTx,
  sealCosignToken,
} from "./cosign-token";
import {
  SOLANA_V1_VERSION_BYTE,
  buildV1Transaction,
  parseV1Transaction,
  signV1Transaction,
  verifyV1TransactionSignatures,
} from "./solana-v1-tx";

process.env.COSIGN_SECRET = "test-cosign-secret-for-unit-tests-only-32bytes";

const RECENT_BLOCKHASH = bs58.encode(new Uint8Array(32).fill(7));

function buildSponsoredMintTx(sponsor: Keypair, user: Keypair, mint: Keypair, lamports = 1_000_000): Transaction {
  const tx = new Transaction({
    feePayer: sponsor.publicKey,
    recentBlockhash: RECENT_BLOCKHASH,
  });
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
    SystemProgram.createAccount({
      fromPubkey: sponsor.publicKey,
      newAccountPubkey: mint.publicKey,
      lamports,
      space: 82,
      programId: SystemProgram.programId,
    }),
    // Dummy instruction requiring user as signer (mirrors curve/create/manage)
    new TransactionInstruction({
      programId: SystemProgram.programId,
      keys: [{ pubkey: user.publicKey, isSigner: true, isWritable: false }],
      data: Buffer.from([1, 2, 3]),
    }),
  );
  return tx;
}

describe("cosign-token (Phantom sign-first flow)", () => {
  it("builds unsigned tx -> user signs first -> server verifies & co-signs sponsor + mint", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const built = buildSponsoredMintTx(sponsor, user, mint);
    const expectedSig = bs58.encode(nacl.sign.detached(built.serializeMessage(), sponsor.secretKey));

    // Server seals token WITHOUT signing the tx
    const cosignToken = await sealCosignToken({
      tx: built,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });
    const unsignedB64 = built.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");

    // Client deserializes and confirms ZERO pre-signatures
    const clientTx = Transaction.from(Buffer.from(unsignedB64, "base64"));
    assert.equal(clientTx.signatures.length, 3);
    assert.ok(clientTx.signatures.every((s) => s.signature === null), "tx must arrive completely unsigned");

    // Phantom signs FIRST
    clientTx.partialSign(user);
    const userSignedB64 = clientTx
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");

    // Server verifies message hash + user sig, adds sponsor + mint sigs
    const res = await cosignUserSignedTx({
      txBase64: userSignedB64,
      cosignToken,
      loadSponsor: () => sponsor,
    });

    assert.equal(res.signature, expectedSig);
    assert.equal(res.signedTx!.verifySignatures(true), true);
    const roundTrip = Transaction.from(Buffer.from(res.signedBase64, "base64"));
    assert.equal(roundTrip.verifySignatures(true), true);
  });

  it("supports pool flow (user feePayer + ephemeral positionNft, no sponsor)", async () => {
    const user = Keypair.generate();
    const positionNft = Keypair.generate();

    const tx = new Transaction({ feePayer: user.publicKey, recentBlockhash: RECENT_BLOCKHASH }).add(
      SystemProgram.createAccount({
        fromPubkey: user.publicKey,
        newAccountPubkey: positionNft.publicKey,
        lamports: 2_000_000,
        space: 82,
        programId: SystemProgram.programId,
      }),
    );

    const cosignToken = await sealCosignToken({
      tx,
      userPubkey: user.publicKey.toBase58(),
      ephemeralKeypairs: [positionNft],
    });
    const unsignedB64 = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
    const clientTx = Transaction.from(Buffer.from(unsignedB64, "base64"));
    assert.ok(clientTx.signatures.every((s) => s.signature === null));

    clientTx.partialSign(user);
    const userSignedB64 = clientTx
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");

    const res = await cosignUserSignedTx({ txBase64: userSignedB64, cosignToken });
    assert.equal(res.signedTx!.verifySignatures(true), true);
  });

  it("rejects tampered transaction message (extra transfer draining sponsor)", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();
    const attacker = Keypair.generate();

    const built = buildSponsoredMintTx(sponsor, user, mint);
    const cosignToken = await sealCosignToken({
      tx: built,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // Attacker modifies the tx to drain sponsor SOL and signs as user
    const tampered = buildSponsoredMintTx(sponsor, user, mint);
    tampered.add(
      SystemProgram.transfer({
        fromPubkey: sponsor.publicKey,
        toPubkey: attacker.publicKey,
        lamports: 500_000_000,
      }),
    );
    tampered.partialSign(user);
    const tamperedB64 = tampered
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");

    await assert.rejects(
      () => cosignUserSignedTx({ txBase64: tamperedB64, cosignToken, loadSponsor: () => sponsor }),
      (err: unknown) => err instanceof CosignError && /modified after build/i.test(err.message),
    );
  });

  it("rejects missing or invalid user signature", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const built = buildSponsoredMintTx(sponsor, user, mint);
    const cosignToken = await sealCosignToken({
      tx: built,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // Submit without user signature
    const unsignedB64 = built
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");
    await assert.rejects(
      () => cosignUserSignedTx({ txBase64: unsignedB64, cosignToken, loadSponsor: () => sponsor }),
      (err: unknown) => err instanceof CosignError && /wallet signature/i.test(err.message),
    );

    // Submit with forged user signature
    const forged = Transaction.from(Buffer.from(unsignedB64, "base64"));
    const userSlot = forged.signatures.find((s) => s.publicKey.equals(user.publicKey))!;
    userSlot.signature = Buffer.alloc(64, 0xab);
    const forgedB64 = forged
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");
    await assert.rejects(
      () => cosignUserSignedTx({ txBase64: forgedB64, cosignToken, loadSponsor: () => sponsor }),
      (err: unknown) => err instanceof CosignError && /wallet signature/i.test(err.message),
    );
  });

  it("rejects expired or tampered co-sign tokens", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const built = buildSponsoredMintTx(sponsor, user, mint);
    const t0 = 1_700_000_000_000;
    const cosignToken = await sealCosignToken({
      tx: built,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
      ttlMs: 60_000,
      nowMs: t0,
    });

    built.partialSign(user);
    const userSignedB64 = built
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");

    // Expired
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: userSignedB64,
          cosignToken,
          loadSponsor: () => sponsor,
          nowMs: t0 + 61_000,
        }),
      (err: unknown) => err instanceof CosignError && /expired/i.test(err.message),
    );

    // Tampered ciphertext/tag byte (flip a non-padding character in the middle)
    const mid = Math.floor(cosignToken.length / 2);
    const badToken =
      cosignToken.slice(0, mid) +
      (cosignToken[mid] === "A" ? "B" : "A") +
      cosignToken.slice(mid + 1);
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: userSignedB64,
          cosignToken: badToken,
          loadSponsor: () => sponsor,
          nowMs: t0 + 1_000,
        }),
      (err: unknown) => err instanceof CosignError && /Invalid co-sign token/i.test(err.message),
    );
  });

  it("allows Phantom-injected read-only Lighthouse and capped ComputeBudget instructions", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    // Build tx without ComputeBudget (mirrors /create)
    const built = new Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: RECENT_BLOCKHASH,
    }).add(
      SystemProgram.createAccount({
        fromPubkey: sponsor.publicKey,
        newAccountPubkey: mint.publicKey,
        lamports: 1_000_000,
        space: 82,
        programId: SystemProgram.programId,
      }),
      new TransactionInstruction({
        programId: SystemProgram.programId,
        keys: [{ pubkey: user.publicKey, isSigner: true, isWritable: false }],
        data: Buffer.from([1, 2, 3]),
      }),
    );

    const cosignToken = await sealCosignToken({
      tx: built,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // Simulate Phantom mobile adding ComputeBudget + read-only Lighthouse assertion before signing
    const phantomTx = Transaction.from(
      built.serialize({ requireAllSignatures: false, verifySignatures: false }),
    );
    phantomTx.instructions.unshift(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }),
    );
    phantomTx.add(
      new TransactionInstruction({
        programId: new PublicKey(LIGHTHOUSE_PROGRAM_ID),
        keys: [{ pubkey: user.publicKey, isSigner: false, isWritable: false }],
        data: Buffer.from([0x01, 0x02, 0x03, 0x04]),
      }),
    );
    phantomTx.partialSign(user);

    const userSignedB64 = phantomTx
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64");

    const res = await cosignUserSignedTx({
      txBase64: userSignedB64,
      cosignToken,
      loadSponsor: () => sponsor,
    });

    assert.equal(res.signedTx!.verifySignatures(true), true);
  });

  it("rejects writable Lighthouse instructions and excessive ComputeBudget priority fees", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const built = buildSponsoredMintTx(sponsor, user, mint);
    const cosignToken = await sealCosignToken({
      tx: built,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // 1) Lighthouse instruction introducing a new writable account must be rejected
    const extraAccount = Keypair.generate().publicKey;
    const badLighthouse = Transaction.from(
      built.serialize({ requireAllSignatures: false, verifySignatures: false }),
    );
    badLighthouse.add(
      new TransactionInstruction({
        programId: new PublicKey(LIGHTHOUSE_PROGRAM_ID),
        keys: [{ pubkey: extraAccount, isSigner: false, isWritable: true }],
        data: Buffer.from([0x01]),
      }),
    );
    badLighthouse.partialSign(user);
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: badLighthouse
            .serialize({ requireAllSignatures: false, verifySignatures: false })
            .toString("base64"),
          cosignToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /modified after build/i.test(err.message),
    );

    // 2) Excessive ComputeUnitPrice (> 1_000_000 microLamports) must be rejected to prevent sponsor drain
    const badFee = Transaction.from(
      built.serialize({ requireAllSignatures: false, verifySignatures: false }),
    );
    badFee.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000_000 }));
    badFee.partialSign(user);
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: badFee
            .serialize({ requireAllSignatures: false, verifySignatures: false })
            .toString("base64"),
          cosignToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /modified after build/i.test(err.message),
    );
  });
});

describe("cosign-token (Solana v1 / SIMD-0385)", () => {
  const BLOCKHASH = "11111111111111111111111111111111";
  const V1_CONFIG = {
    computeUnitLimit: 200_000,
    priorityFeeLamports: 10_000,
    loadedAccountsDataSizeLimit: 4 * 1024 * 1024,
  };

  function buildV1SponsoredMintIxs(sponsor: Keypair, user: Keypair, mint: Keypair) {
    return [
      SystemProgram.createAccount({
        fromPubkey: sponsor.publicKey,
        newAccountPubkey: mint.publicKey,
        lamports: 1_461_600,
        space: 82,
        programId: SystemProgram.programId,
      }),
      SystemProgram.transfer({
        fromPubkey: user.publicKey,
        toPubkey: sponsor.publicKey,
        lamports: 1_000,
      }),
    ];
  }

  it("seals and co-signs a Solana v1 (SIMD-0385) sponsored + ephemeral tx", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const unsigned = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: buildV1SponsoredMintIxs(sponsor, user, mint),
      config: V1_CONFIG,
      signers: [],
      requireAllSignatures: false,
    });
    assert.equal(unsigned.raw[0], SOLANA_V1_VERSION_BYTE);

    const cosignToken = await sealCosignToken({
      v1Tx: unsigned,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    const userSigned = signV1Transaction(unsigned.raw, user);
    const res = await cosignUserSignedTx({
      txBase64: Buffer.from(userSigned).toString("base64"),
      cosignToken,
      loadSponsor: () => sponsor,
    });

    assert.equal(res.txVersion, "v1");
    assert.equal(res.signedRaw[0], SOLANA_V1_VERSION_BYTE);
    assert.equal(verifyV1TransactionSignatures(res.signedRaw), true);
    const parsed = parseV1Transaction(res.signedRaw);
    assert.equal(parsed.numRequiredSignatures, 3);
    assert.equal(res.signature.length > 40, true);
  });

  it("rejects tampered Solana v1 transaction message bytes", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();
    const attacker = Keypair.generate();

    const unsigned = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: buildV1SponsoredMintIxs(sponsor, user, mint),
      config: V1_CONFIG,
      signers: [],
      requireAllSignatures: false,
    });
    const cosignToken = await sealCosignToken({
      v1Tx: unsigned,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    const tampered = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: [
        ...buildV1SponsoredMintIxs(sponsor, user, mint),
        SystemProgram.transfer({
          fromPubkey: sponsor.publicKey,
          toPubkey: attacker.publicKey,
          lamports: 1_000_000_000,
        }),
      ],
      config: V1_CONFIG,
      signers: [user],
      requireAllSignatures: false,
    });

    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: tampered.base64,
          cosignToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /modified after build/i.test(err.message),
    );
  });

  it("rejects missing or forged user signature on Solana v1 transaction", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();
    const imposter = Keypair.generate();

    const unsigned = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: buildV1SponsoredMintIxs(sponsor, user, mint),
      config: V1_CONFIG,
      signers: [],
      requireAllSignatures: false,
    });
    const cosignToken = await sealCosignToken({
      v1Tx: unsigned,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // Unsigned
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: unsigned.base64,
          cosignToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /signature/i.test(err.message),
    );

    // Forged signature in user's slot
    const parsed = parseV1Transaction(unsigned.raw);
    const userIdx = parsed.accountKeys.slice(0, parsed.numRequiredSignatures).indexOf(user.publicKey.toBase58());
    const forged = new Uint8Array(unsigned.raw);
    const fakeSig = nacl.sign.detached(parsed.messageBytes, imposter.secretKey);
    forged.set(fakeSig, parsed.messageBytes.length + userIdx * 64);

    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: Buffer.from(forged).toString("base64"),
          cosignToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /signature/i.test(err.message),
    );
  });

  it("rejects cross-format confusion between legacy and Solana v1 tokens", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const legacyBuilt = buildSponsoredMintTx(sponsor, user, mint);
    const legacyToken = await sealCosignToken({
      tx: legacyBuilt,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    const v1Unsigned = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: buildV1SponsoredMintIxs(sponsor, user, mint),
      config: V1_CONFIG,
      signers: [user],
      requireAllSignatures: false,
    });
    const v1Token = await sealCosignToken({
      v1Tx: v1Unsigned,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // v1 tx against legacy token -> rejected
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: v1Unsigned.base64,
          cosignToken: legacyToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /encoding/i.test(err.message),
    );

    // legacy tx against v1 token -> rejected
    legacyBuilt.partialSign(user);
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: legacyBuilt
            .serialize({ requireAllSignatures: false, verifySignatures: false })
            .toString("base64"),
          cosignToken: v1Token,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /encoding/i.test(err.message),
    );
  });

  it("allows safe read-only Lighthouse + capped priority fee on v1, rejects excessive priority fee", async () => {
    const sponsor = Keypair.generate();
    const user = Keypair.generate();
    const mint = Keypair.generate();

    const unsigned = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: buildV1SponsoredMintIxs(sponsor, user, mint),
      config: V1_CONFIG,
      signers: [],
      requireAllSignatures: false,
    });
    const cosignToken = await sealCosignToken({
      v1Tx: unsigned,
      userPubkey: user.publicKey.toBase58(),
      sponsorPubkey: sponsor.publicKey.toBase58(),
      ephemeralKeypairs: [mint],
    });

    // Safe read-only Lighthouse guard + bumped priority fee within cap
    const withGuard = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: [
        ...buildV1SponsoredMintIxs(sponsor, user, mint),
        new TransactionInstruction({
          programId: new PublicKey(LIGHTHOUSE_PROGRAM_ID),
          keys: [{ pubkey: user.publicKey, isSigner: false, isWritable: false }],
          data: Buffer.from([0x01, 0x02]),
        }),
      ],
      config: { ...V1_CONFIG, priorityFeeLamports: 25_000 },
      signers: [user],
      requireAllSignatures: false,
    });

    const res = await cosignUserSignedTx({
      txBase64: withGuard.base64,
      cosignToken,
      loadSponsor: () => sponsor,
    });
    assert.equal(verifyV1TransactionSignatures(res.signedRaw), true);

    // Excessive priority fee (> MAX_V1_PRIORITY_FEE_LAMPORTS) -> rejected
    const badFee = buildV1Transaction({
      feePayer: sponsor.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: buildV1SponsoredMintIxs(sponsor, user, mint),
      config: {
        ...V1_CONFIG,
        priorityFeeLamports: MAX_V1_PRIORITY_FEE_LAMPORTS + BigInt(1),
      },
      signers: [user],
      requireAllSignatures: false,
    });
    await assert.rejects(
      () =>
        cosignUserSignedTx({
          txBase64: badFee.base64,
          cosignToken,
          loadSponsor: () => sponsor,
        }),
      (err: unknown) => err instanceof CosignError && /modified after build/i.test(err.message),
    );
  });
});
