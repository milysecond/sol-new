/** Bundle and run the Fair launch, Solana v1 tx builder, and settlement/graduation tests. Offline. */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = path.join(path.dirname(require.resolve("esbuild/package.json")), "bin/esbuild");

const suites = [
  { entry: "src/lib/fair-launch.test.ts", out: "fair-test.mjs" },
  { entry: "src/lib/fair-settlement-tx.test.ts", out: "fair-settlement-test.mjs" },
  { entry: "src/lib/fair-launch-fee.test.ts", out: "fair-fee-test.mjs" },
  { entry: "src/lib/flat-launch-fee.test.ts", out: "flat-fee-test.mjs" },
];

const outfiles = [];
for (const s of suites) {
  const outfile = path.join(root, "node_modules", ".cache", s.out);
  const build = spawnSync(
    esbuild,
    [
      path.join(root, s.entry),
      "--bundle",
      "--platform=node",
      "--format=esm",
      `--outfile=${outfile}`,
      "--alias:@=./src",
      "--external:node:*",
      "--external:@solana/web3.js",
      "--external:@solana/spl-token",
      "--external:tweetnacl",
      "--external:bs58",
      "--banner:js=import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
    ],
    { stdio: "inherit", cwd: root },
  );
  if (build.status !== 0) process.exit(build.status ?? 1);
  outfiles.push(outfile);
}

const run = spawnSync(process.execPath, ["--test", ...outfiles], { stdio: "inherit", env: process.env, cwd: root });
process.exit(run.status ?? 1);
