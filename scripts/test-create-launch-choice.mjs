/** Bundle and run the /create Curve-default launch choice tests (src/lib/create-launch-choice.test.ts). */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = path.join(path.dirname(require.resolve("esbuild/package.json")), "bin/esbuild");
const outfile = path.join(root, "node_modules", ".cache", "create-launch-choice-test.cjs");

const build = spawnSync(
  esbuild,
  [path.join(root, "src/lib/create-launch-choice.test.ts"), "--bundle", "--platform=node", "--format=cjs", "--outfile=" + outfile],
  { stdio: "inherit" },
);
if (build.status !== 0) process.exit(build.status ?? 1);
const run = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exit(run.status ?? 1);
