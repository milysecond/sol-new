// Checks the compressed NFT mint path without sending anything on-chain.
// 1. Source check: the removed Helius `mintCompressedNft` RPC method is no longer called.
// 2. If CNFT_SIM=1 and MINT_DEV_KEYPAIR is set: builds the tree-create + mintV1
//    transactions with Bubblegum and SIMULATES them on mainnet (sigVerify off).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";

const src = fs.readFileSync(new URL("../src/lib/mint-cnft.ts", import.meta.url), "utf8");
assert.ok(!/method:\s*["']mintCompressedNft["']/.test(src), "must not call the removed Helius mintCompressedNft RPC");
assert.ok(src.includes("mintV1("), "mints through Bubblegum mintV1");
assert.ok(src.includes("createTree("), "creates the sol.new Bubblegum tree");
console.log("ok: mint-cnft no longer calls the removed Helius RPC method");

if (process.env.CNFT_SIM !== "1") process.exit(0);

const { Keypair, PublicKey, Transaction, VersionedTransaction } = await import("@solana/web3.js");
const raw = process.env.MINT_DEV_KEYPAIR.trim();
const dev = raw.startsWith("[")
  ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)))
  : Keypair.fromSecretKey((await import("bs58")).default.decode(raw));
const treeKp = Keypair.fromSeed(
  createHash("sha256").update("sol.new/cnft-tree/v1/").update("mainnet").update("/").update(dev.secretKey).digest(),
);
console.log("tree", treeKp.publicKey.toBase58());

const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
const umiMod = await import("@metaplex-foundation/umi");
const bg = await import("@metaplex-foundation/mpl-bubblegum");
const rpc = "https://solana.publicnode.com";
const umi = createUmi(rpc).use(bg.mplBubblegum());
const signer = umiMod.createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(dev.secretKey));
umi.use(umiMod.keypairIdentity(signer));
const treePk = treeKp.publicKey.toBase58();
const exists = (await umi.rpc.getAccount(treePk)).exists;
console.log("tree exists:", exists);

const conn = new (await import("@solana/web3.js")).Connection(rpc, "confirmed");
async function simulate(builder, label) {
  const tx = await builder.buildWithLatestBlockhash(umi);
  const bytes = umi.transactions.serialize(tx);
  const vtx = VersionedTransaction.deserialize(bytes);
  const sim = await conn.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true });
  console.log(label, "err:", JSON.stringify(sim.value.err), "units:", sim.value.unitsConsumed);
  if (sim.value.err) console.log((sim.value.logs || []).slice(-8).join("\n"));
  return sim.value.err;
}

if (!exists) {
  const merkleTree = umiMod.createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(treeKp.secretKey));
  const b = await bg.createTree(umi, { merkleTree, maxDepth: 14, maxBufferSize: 64, canopyDepth: 0, public: false, treeCreator: signer, payer: signer });
  const err = await simulate(b, "createTree (simulate only)");
  assert.equal(err, null, "tree creation simulates cleanly");
  console.log("tree not created yet: mint simulation needs the tree on-chain; create-tree simulation passed");
} else {
  const b = bg.mintV1(umi, {
    leafOwner: dev.publicKey.toBase58(),
    merkleTree: treePk,
    payer: signer,
    treeCreatorOrDelegate: signer,
    metadata: { name: "sim", symbol: "NFT", uri: "https://sol.new/metadata/sim.json", sellerFeeBasisPoints: 0, collection: null, creators: [] },
  });
  const err = await simulate(b, "mintV1 (simulate only)");
  assert.equal(err, null, "mint simulates cleanly");
}
