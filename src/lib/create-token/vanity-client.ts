import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";

/**
 * Browser helper for vanity mints on launch types that build transactions
 * client-side (Meteora / Genesis on /token, Float). The server reserves the
 * address and adds the mint signature; the secret never reaches the browser.
 */
export type VanityReservation = { reservationId: string; mint: PublicKey };

export async function reserveVanityMint(category: string, network: "mainnet" | "devnet" = "mainnet"): Promise<VanityReservation> {
  const res = await fetch("/api/create/vanity/reserve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category, network }),
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; reservationId?: string; mint?: string; error?: string };
  if (!res.ok || !j.ok || !j.reservationId || !j.mint) {
    throw new Error(j.error || "Could not reserve that address style. Pick another one.");
  }
  return { reservationId: j.reservationId, mint: new PublicKey(j.mint) };
}

// One Turnstile token per reservation: the server checks it on the first
// signature and remembers the reservation for later signatures (Genesis).
const botCheckedReservations = new Set<string>();

async function signRaw(reservationId: string, raw: Uint8Array, done: boolean): Promise<Uint8Array> {
  let botFields: { turnstileToken?: string } = {};
  if (!botCheckedReservations.has(reservationId)) {
    const { getLaunchTurnstileToken } = await import("@/components/launch-bot-check");
    botFields = await getLaunchTurnstileToken("vanity_launch");
  }
  let bin = "";
  for (const b of raw) bin += String.fromCharCode(b);
  const res = await fetch("/api/create/vanity/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...botFields, reservationId, tx: btoa(bin), done }),
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; tx?: string; error?: string };
  if (!res.ok || !j.ok || !j.tx) throw new Error(j.error || "Could not sign with the reserved address.");
  botCheckedReservations.add(reservationId);
  const dec = atob(j.tx);
  const out = new Uint8Array(dec.length);
  for (let i = 0; i < dec.length; i++) out[i] = dec.charCodeAt(i);
  return out;
}

export async function signLegacyWithVanityMint(r: VanityReservation, tx: Transaction, done = false): Promise<Transaction> {
  const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  return Transaction.from(await signRaw(r.reservationId, raw, done));
}

export async function signVersionedWithVanityMint(
  r: VanityReservation,
  tx: VersionedTransaction,
  done = false,
): Promise<VersionedTransaction> {
  return VersionedTransaction.deserialize(await signRaw(r.reservationId, tx.serialize(), done));
}

export async function finishVanityReservation(r: VanityReservation | null): Promise<void> {
  if (!r) return;
  await fetch("/api/create/vanity/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reservationId: r.reservationId, done: true }),
  }).catch(() => {});
}

export async function releaseVanityReservation(r: VanityReservation | null): Promise<void> {
  if (!r) return;
  await fetch("/api/create/vanity/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reservationId: r.reservationId, release: true }),
  }).catch(() => {});
}

/** Minimal Keypair-like shim is NOT used: mint secrets stay on the server. */
export type _Unused = Keypair | undefined;

/**
 * Umi signer for a server-reserved vanity mint: serializes the transaction,
 * asks /api/create/vanity/sign to add the mint signature, and deserializes it.
 */
export function createRemoteVanityMintSigner(
  umi: {
    transactions: {
      serialize: (tx: import("@metaplex-foundation/umi").Transaction) => Uint8Array;
      deserialize: (bytes: Uint8Array) => import("@metaplex-foundation/umi").Transaction;
    };
  },
  r: VanityReservation,
): import("@metaplex-foundation/umi").Signer {
  const signOne = async (tx: import("@metaplex-foundation/umi").Transaction) =>
    umi.transactions.deserialize(await signRaw(r.reservationId, umi.transactions.serialize(tx), false));
  return {
    publicKey: r.mint.toBase58() as import("@metaplex-foundation/umi").Signer["publicKey"],
    signMessage: async () => {
      throw new Error("Message signing is not supported for a reserved vanity mint.");
    },
    signTransaction: signOne,
    signAllTransactions: async (txs) => Promise.all(txs.map(signOne)),
  };
}
