/**
 * Bundle and run the audit Pass 2 Critical/High tests (src/lib/pass2.test.ts).
 * No network, no real Turso: DB tests run on a throwaway local libsql file.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = path.join(path.dirname(require.resolve("esbuild/package.json")), "bin/esbuild");
const outfile = path.join(root, "node_modules", ".cache", "pass2-test.cjs");

const build = spawnSync(
  esbuild,
  [
    path.join(root, "src/lib/pass2.test.ts"),
    "--bundle",
    "--platform=node",
    "--format=cjs",
    `--outfile=${outfile}`,
    "--external:node:*",
    "--external:@solana/web3.js",
    "--external:@solana/spl-token",
    "--external:@libsql/client",
    "--external:next",
    "--external:next/*",
    "--external:@opennextjs/cloudflare",
  ],
  { stdio: "inherit" },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const dir = mkdtempSync(path.join(os.tmpdir(), "solnew-pass2-"));
const env = { ...process.env, TURSO_URL: `file:${path.join(dir, "test.db")}`, TURSO_AUTH_TOKEN: "" };
for (const k of ["BRIDGE_WEBHOOK_PUBLIC_KEY", "ORYNTH_WEBHOOK_SECRET", "NEXT_PUBLIC_SITE_URL"]) delete env[k];
const run = spawnSync(process.execPath, ["--test", "--test-concurrency=1", outfile], { stdio: "inherit", env });
rmSync(dir, { recursive: true, force: true });
process.exit(run.status ?? 1);
