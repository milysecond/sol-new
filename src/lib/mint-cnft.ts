/**
 * Compressed NFT mint — platform-sponsored, via Metaplex Bubblegum.
 *
 * Helius removed its proprietary `mintCompressedNft` RPC method (every RPC,
 * Helius included, now answers -32601 "Method not found"), so sol.new mints
 * cNFTs itself into its own Bubblegum tree. The tree keypair is derived
 * deterministically from the dev wallet (MINT_DEV_KEYPAIR), which is also the
 * tree creator, payer and mint authority. The tree is created on the first
 * mint (one-time rent, ~0.08 SOL for 16,384 leaves). Server-only.
 */
import { createHash } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { loadDevWallet, devWalletConfigured } from "@/lib/create-token/dev-wallet";
import { mainnetRpcEndpoints, devnetRpcEndpoints } from "@/lib/rpc-server";

export type CnftNetwork = "mainnet" | "devnet";

export const CNFT_TREE_MAX_DEPTH = 14;
export const CNFT_TREE_MAX_BUFFER = 64;
export const CNFT_TREE_CANOPY = 0;

export interface MintCompressedNftOpts {
  owner: string;
  name: string;
  symbol?: string;
  /** Off-chain metadata JSON URI (https or data:) */
  uri?: string;
  /** Image URL or data: URI — used when no metadata uri is given */
  imageUrl?: string;
  description?: string;
  network?: CnftNetwork;
  externalUrl?: string;
  attributes?: { trait_type: string; value: string }[];
}

/** Deterministic Bubblegum tree keypair for a network (never persisted). */
export function deriveCnftTreeKeypair(dev: Keypair, network: CnftNetwork): Keypair {
  const seed = createHash("sha256")
    .update("sol.new/cnft-tree/v1/")
    .update(network)
    .update("/")
    .update(dev.secretKey)
    .digest();
  return Keypair.fromSeed(seed);
}

/** Public tree address (safe to show), or null when the dev wallet isn't configured. */
export function cnftTreeAddress(network: CnftNetwork = "mainnet"): string | null {
  if (!devWalletConfigured()) return null;
  return deriveCnftTreeKeypair(loadDevWallet(), network).publicKey.toBase58();
}

function endpointsFor(network: CnftNetwork): string[] {
  const list = network === "devnet" ? devnetRpcEndpoints() : mainnetRpcEndpoints();
  if (list.length) return list;
  return network === "devnet" ? ["https://api.devnet.solana.com"] : [];
}

function isTransportError(e: unknown): boolean {
  const msg = String((e as Error)?.message || e).toLowerCase();
  return (
    msg.includes("403") ||
    msg.includes("402") ||
    msg.includes("503") ||
    msg.includes("fetch failed") ||
    msg.includes("not available on your current plan")
  );
}

async function mintOn(
  rpc: string,
  dev: Keypair,
  treeKp: Keypair,
  owner: PublicKey,
  opts: MintCompressedNftOpts,
): Promise<{ assetId: string; signature: string }> {
  const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
  const umiMod = await import("@metaplex-foundation/umi");
  const bg = await import("@metaplex-foundation/mpl-bubblegum");

  const umi = createUmi(rpc).use(bg.mplBubblegum());
  const signer = umiMod.createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(dev.secretKey));
  umi.use(umiMod.keypairIdentity(signer));
  const treePk = treeKp.publicKey.toBase58();

  const exists = async () => Boolean((await umi.rpc.getAccount(treePk as never)).exists);

  if (!(await exists())) {
    const merkleTree = umiMod.createSignerFromKeypair(
      umi,
      umi.eddsa.createKeypairFromSecretKey(treeKp.secretKey),
    );
    try {
      const builder = await bg.createTree(umi, {
        merkleTree,
        maxDepth: CNFT_TREE_MAX_DEPTH,
        maxBufferSize: CNFT_TREE_MAX_BUFFER,
        canopyDepth: CNFT_TREE_CANOPY,
        public: false,
        treeCreator: signer,
        payer: signer,
      });
      await builder.sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
    } catch (e) {
      // A concurrent first mint may have created it already.
      if (!(await exists())) throw e;
    }
  }

  const cfg = await bg.fetchTreeConfigFromSeeds(umi, { merkleTree: treePk as never });
  const before = BigInt(cfg.numMinted);
  if (before >= BigInt(2 ** CNFT_TREE_MAX_DEPTH)) {
    throw new Error("Compressed NFT tree is full");
  }

  const builder = bg.mintV1(umi, {
    leafOwner: owner.toBase58() as never,
    merkleTree: treePk as never,
    payer: signer,
    treeCreatorOrDelegate: signer,
    metadata: {
      name: opts.name.slice(0, 32),
      symbol: (opts.symbol || "NFT").slice(0, 10),
      uri: opts.uri || opts.imageUrl || "",
      sellerFeeBasisPoints: 0,
      collection: null,
      creators: [{ address: dev.publicKey.toBase58() as never, verified: false, share: 100 }],
    },
  });
  const res = await builder.sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
  const signature = umiMod.base58.deserialize(res.signature)[0];

  let assetId: string | undefined;
  try {
    const leaf = await bg.parseLeafFromMintV1Transaction(umi, res.signature);
    assetId = leaf.id?.toString();
  } catch {
    /* fall back to the leaf index read before minting */
  }
  if (!assetId) {
    const [pda] = bg.findLeafAssetIdPda(umi, { merkleTree: treePk as never, leafIndex: before });
    assetId = pda.toString();
  }
  return { assetId, signature };
}

export async function mintCompressedNft(
  opts: MintCompressedNftOpts,
): Promise<{ assetId: string; signature: string }> {
  if (!opts.uri && !opts.imageUrl) {
    throw new Error("mintCompressedNft requires uri or imageUrl");
  }
  let owner: PublicKey;
  try {
    owner = new PublicKey(opts.owner);
  } catch {
    throw new Error("Invalid owner address");
  }
  if (!devWalletConfigured()) {
    throw new Error("Compressed NFT minting is not configured on the server");
  }
  const network: CnftNetwork = opts.network === "devnet" ? "devnet" : "mainnet";
  const dev = loadDevWallet();
  const treeKp = deriveCnftTreeKeypair(dev, network);

  let lastErr: unknown = null;
  for (const rpc of endpointsFor(network)) {
    try {
      return await mintOn(rpc, dev, treeKp, owner, opts);
    } catch (e) {
      lastErr = e;
      if (!isTransportError(e)) throw e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Compressed NFT mint failed");
}
