/** Bundle and run the WhatsApp bot unit tests (src/lib/whatsapp-bot.test.ts). Offline. */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = path.join(path.dirname(require.resolve("esbuild/package.json")), "bin/esbuild");
const outfile = path.join(root, "node_modules", ".cache", "whatsapp-bot-test.mjs");

const build = spawnSync(
  esbuild,
  [
    path.join(root, "src/lib/whatsapp-bot.test.ts"),
    "--bundle",
    "--platform=node",
    "--format=esm",
    `--outfile=${outfile}`,
    "--alias:@=./src",
    "--external:node:*",
    "--external:@solana/web3.js",
    "--external:@solana/spl-token",
    "--external:@meteora-ag/dynamic-bonding-curve-sdk",
    "--external:@libsql/client",
    "--external:tweetnacl",
    "--external:bs58",
    "--banner:js=import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  ],
  { stdio: "inherit", cwd: root },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const run = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit", env: process.env, cwd: root });
process.exit(run.status ?? 1);
