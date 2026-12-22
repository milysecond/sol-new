/** Bundle and run the 404 "Not Funded" page tests (src/lib/not-funded-404.test.tsx). */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = path.join(path.dirname(require.resolve("esbuild/package.json")), "bin/esbuild");
const outfile = path.join(root, "node_modules", ".cache", "not-funded-404-test.cjs");

const build = spawnSync(
  esbuild,
  [path.join(root, "src/lib/not-funded-404.test.tsx"), "--bundle", "--platform=node", "--format=cjs", "--jsx=automatic", "--outfile=" + outfile],
  { stdio: "inherit" },
);
if (build.status !== 0) process.exit(build.status ?? 1);
const run = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exit(run.status ?? 1);
