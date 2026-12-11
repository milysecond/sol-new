/**
 * Top up the /create dev wallet's Irys balance (pays for image + metadata uploads,
 * ~4,000 lamports each). Dry run by default; --apply sends the SOL.
 *
 *   MINT_DEV_KEYPAIR_FILE=/path/key.json node scripts/irys-fund.mjs 0.005 [--apply]
 *
 * Never prints the key. Uses the public mainnet RPC unless SOLANA_RPC is set.
 */
import fs from "node:fs";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";

const NODE = "https://uploader.irys.xyz";
const sol = Number(process.argv[2] || "0");
const apply = process.argv.includes("--apply");
if (!(sol > 0 && sol <= 0.1)) {
  console.error("Usage: node scripts/irys-fund.mjs <sol 0-0.1> [--apply]");
  process.exit(1);
}
const file = process.env.MINT_DEV_KEYPAIR_FILE;
if (!file) {
  console.error("Set MINT_DEV_KEYPAIR_FILE");
  process.exit(1);
}
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
const info = await (await fetch(`${NODE}/info`)).json();
const to = new PublicKey(info.addresses.solana);
const bal = await (await fetch(`${NODE}/account/balance/solana?address=${kp.publicKey.toBase58()}`)).json();
console.log(`dev wallet ${kp.publicKey.toBase58()} · Irys balance ${bal.balance} lamports · Irys address ${to.toBase58()}`);
if (!apply) {
  console.log(`Dry run: would send ${sol} SOL. Re-run with --apply.`);
  process.exit(0);
}
const conn = new Connection(process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
const tx = new Transaction().add(
  SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: to, lamports: Math.round(sol * 1e9) }),
);
const sig = await sendAndConfirmTransaction(conn, tx, [kp], { commitment: "confirmed" });
console.log(`sent ${sol} SOL: ${sig}`);
for (let i = 0; i < 10; i++) {
  const r = await fetch(`${NODE}/account/balance/solana`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tx_id: sig }),
  });
  const t = await r.text();
  if (r.ok) {
    console.log(`registered with Irys: ${t.slice(0, 200)}`);
    break;
  }
  console.log(`waiting for Irys (${r.status}) ${t.slice(0, 120)}`);
  await new Promise((res) => setTimeout(res, 5000));
}
const after = await (await fetch(`${NODE}/account/balance/solana?address=${kp.publicKey.toBase58()}`)).json();
console.log(`Irys balance now ${after.balance} lamports`);
