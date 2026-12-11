/**
 * Bundle and run the client-side tx verifier tests (offline; valid txs come from the real server builders).
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = path.join(path.dirname(require.resolve("esbuild/package.json")), "bin/esbuild");
const outfile = path.join(root, "node_modules", ".cache", "verify-tx-test.mjs");

const build = spawnSync(
  esbuild,
  [
    path.join(root, "src/lib/verify-tx.test.ts"),
    "--bundle",
    "--platform=node",
    "--format=esm",
    `--outfile=${outfile}`,
    "--external:node:*",
    "--external:@solana/web3.js",
    "--external:@solana/spl-token",
    "--external:tweetnacl",
    "--external:@meteora-ag/cp-amm-sdk",
    "--external:bn.js",
    "--banner:js=import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  ],
  { stdio: "inherit" },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const run = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit", env: process.env });
process.exit(run.status ?? 1);
