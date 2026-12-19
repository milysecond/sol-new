/**
 * Creates a UMI instance wired to either:
 *  - a @solana/web3.js Keypair (from passkey auth via getPasskeyKeypair()), or
 *  - an external wallet (Phantom / Solflare / Backpack via ConnectorKit / inject).
 */
import type { Keypair } from "@solana/web3.js";
import type { Transaction as UmiTransaction } from "@metaplex-foundation/umi";

export async function createUmiWithKeypair(rpc: string, solanaKeypair: Keypair) {
  const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
  const { genesis } = await import("@metaplex-foundation/genesis");
  const { mplTokenMetadata } = await import("@metaplex-foundation/mpl-token-metadata");
  const { keypairIdentity, createSignerFromKeypair } = await import("@metaplex-foundation/umi");

  const umi = createUmi(rpc).use(genesis()).use(mplTokenMetadata());
  const umiKeypair = umi.eddsa.createKeypairFromSecretKey(solanaKeypair.secretKey);
  const signer = createSignerFromKeypair(umi, umiKeypair);
  umi.use(keypairIdentity(signer));
  return umi;
}

export async function createUmiWithExternalWallet(rpc: string, publicKeyBase58: string) {
  const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
  const { genesis } = await import("@metaplex-foundation/genesis");
  const { mplTokenMetadata } = await import("@metaplex-foundation/mpl-token-metadata");
  const { publicKey, signerIdentity } = await import("@metaplex-foundation/umi");
  const { toWeb3JsTransaction, fromWeb3JsTransaction } = await import(
    "@metaplex-foundation/umi-web3js-adapters"
  );
  const { signTransactionWithInjected } = await import("@/lib/external-wallet");

  const umi = createUmi(rpc).use(genesis()).use(mplTokenMetadata());
  const pk = publicKey(publicKeyBase58);
  const externalSigner = {
    publicKey: pk,
    signMessage: async () => {
      throw new Error("Message signing is not supported via external Umi signer.");
    },
    signTransaction: async (tx: UmiTransaction) => {
      const web3Tx = toWeb3JsTransaction(tx);
      const signed = await signTransactionWithInjected(web3Tx);
      return fromWeb3JsTransaction(signed);
    },
    signAllTransactions: async (txs: UmiTransaction[]) => {
      const out: UmiTransaction[] = [];
      for (const tx of txs) {
        const web3Tx = toWeb3JsTransaction(tx);
        const signed = await signTransactionWithInjected(web3Tx);
        out.push(fromWeb3JsTransaction(signed));
      }
      return out;
    },
  };
  umi.use(signerIdentity(externalSigner));
  return umi;
}

export async function createUmiReadonly(rpc: string) {
  const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
  const { genesis } = await import("@metaplex-foundation/genesis");
  const { mplTokenMetadata } = await import("@metaplex-foundation/mpl-token-metadata");
  return createUmi(rpc).use(genesis()).use(mplTokenMetadata());
}
