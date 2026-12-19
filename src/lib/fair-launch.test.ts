/**
 * Fair launch builder tests (offline, no network).
 * Regression for the mainnet launch failure where Tx 3 failed simulation:
 *  - finalizeV2 must carry all 4 bucket PDAs as read-only remaining accounts
 *    (MissingFinalizeBucketAccounts, 0xb7)
 *  - launch pool end behaviors must include SendQuoteTokenPercentage AND
 *    SendStartPrice targeting the Raydium bucket (0x10e)
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { createUmiWithKeypair } from "@/lib/umi-passkey";
import { buildFairLaunchTransactions, FAIR_PROGRAM_ID } from "@/lib/fair-launch";
import {
  getSetLaunchPoolBucketV2BehaviorsInstructionDataSerializer,
} from "@metaplex-foundation/genesis";

const TX_LIMIT = 1232;
const FINALIZE_V2_DISCRIMINATOR = 46;
const SET_BEHAVIORS_DISCRIMINATOR = 75;

async function buildAll(opts: { minDepositSol?: number; maxDepositSol?: number }) {
  const umi = await createUmiWithKeypair("https://api.mainnet-beta.solana.com", Keypair.generate());
  const built = await buildFairLaunchTransactions(umi, {
    name: "Fair Test",
    symbol: "FAIR",
    uri: "https://sol.new/meta.json",
    creatorWallet: Keypair.generate().publicKey.toBase58(),
    ...opts,
  });
  const decode = async (b: typeof built.tx1Init) => {
    const signed = await b
      .setBlockhash({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 })
      .build(umi);
    const raw = umi.transactions.serialize(signed);
    return { raw, tx: VersionedTransaction.deserialize(raw) };
  };
  return {
    built,
    tx1: await decode(built.tx1Init),
    tx2: await decode(built.tx2Buckets),
    tx3: await decode(built.tx3PoolAndFinalize),
    tx4: await decode(built.tx4ClaimCreator),
  };
}

function genesisIxs(tx: VersionedTransaction) {
  const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
  const programIdx = keys.indexOf(FAIR_PROGRAM_ID);
  return {
    keys,
    ixs: tx.message.compiledInstructions.filter((ix) => ix.programIdIndex === programIdx),
  };
}

const VARIANTS: Array<[string, { minDepositSol?: number; maxDepositSol?: number }]> = [
  ["no deposit limits", {}],
  ["with min/max deposit limits", { minDepositSol: 0.05, maxDepositSol: 10 }],
];

for (const [label, opts] of VARIANTS) {
  describe(`Fair launch builder (${label})`, () => {
    it("finalizeV2 includes all 4 bucket PDAs as read-only remaining accounts", async () => {
      const { built, tx3 } = await buildAll(opts);
      const { keys, ixs } = genesisIxs(tx3.tx);
      const finalize = ixs[ixs.length - 1]!;
      assert.equal(finalize.data[0], FINALIZE_V2_DISCRIMINATOR, "last genesis ix is finalizeV2");
      const accounts = Array.from(finalize.accountKeyIndexes);
      // Fixed accounts: genesisAccount, baseMint, authority. Everything after is remaining.
      const remaining = accounts.slice(3);
      const buckets = {
        fee: built.unlockedFeeBucket,
        raydium: built.raydiumBucket,
        launchPool: built.launchPoolBucket,
        creator: built.unlockedCreatorBucket,
      };
      for (const [name, bucket] of Object.entries(buckets)) {
        const idx = keys.indexOf(bucket);
        assert.ok(idx >= 0, `${name} bucket present in tx3`);
        assert.ok(remaining.includes(idx), `finalizeV2 remaining accounts include ${name} bucket`);
        // Message-level flags are merged across instructions: the launch pool
        // bucket is written by addLaunchPool/setBehaviors in the same tx, so it
        // is writable there. Buckets not written elsewhere must stay read-only.
        if (name !== "launchPool") {
          assert.ok(!tx3.tx.message.isAccountWritable(idx), `${name} bucket is read-only`);
        }
        assert.ok(!tx3.tx.message.isAccountSigner(idx), `${name} bucket is not a signer`);
      }
      assert.equal(remaining.length, 4, "exactly the 4 buckets are remaining accounts");
    });

    it("launch pool end behaviors send quote % and start price to the Raydium bucket", async () => {
      const { built, tx3 } = await buildAll(opts);
      const { ixs } = genesisIxs(tx3.tx);
      const setBehaviors = ixs.find((ix) => ix.data[0] === SET_BEHAVIORS_DISCRIMINATOR);
      assert.ok(setBehaviors, "setLaunchPoolBucketV2Behaviors present in tx3");
      const [decoded] = getSetLaunchPoolBucketV2BehaviorsInstructionDataSerializer().deserialize(
        Uint8Array.from(setBehaviors!.data),
      );
      const behaviors = decoded.endBehaviors as Array<{
        __kind: string;
        destinationBucket: string;
        percentageBps?: number;
      }>;
      const toRaydium = behaviors.filter((b) => String(b.destinationBucket) === built.raydiumBucket);
      assert.equal(
        toRaydium.filter((b) => b.__kind === "SendQuoteTokenPercentage").length,
        1,
        "exactly one SendQuoteTokenPercentage to Raydium",
      );
      assert.equal(
        toRaydium.filter((b) => b.__kind === "SendStartPrice").length,
        1,
        "exactly one SendStartPrice to Raydium",
      );
      const totalBps = behaviors
        .filter((b) => b.__kind === "SendQuoteTokenPercentage")
        .reduce((s, b) => s + (b.percentageBps ?? 0), 0);
      assert.equal(totalBps, 10_000, "quote percentages add up to 100%");
    });

    it("Tx 1–4 stay under the 1232-byte raw transaction limit", async () => {
      const all = await buildAll(opts);
      for (const name of ["tx1", "tx2", "tx3", "tx4"] as const) {
        const size = all[name].raw.length;
        assert.ok(size <= TX_LIMIT, `${name} is ${size} bytes`);
        console.log(`  ${label}: ${name} ${size} bytes`);
      }
    });
  });
}
