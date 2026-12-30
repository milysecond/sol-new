/** Offline tests for the sponsored-launch bot check. No network, no transactions. */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = require("esbuild");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "launch-bot-check-"));
const outfile = path.join(dir, "test.mjs");

const mockDb = "export const db = globalThis.__mockDb;";
const mockNext = "export class NextResponse extends Response { static json(body, init) { return Response.json(body, init); } }";
const aliasDb = {
  name: "mock-db",
  setup(build) {
    build.onResolve({ filter: /(^@\/lib\/db$|^\.\/db$)/ }, () => ({ path: "mock-db", namespace: "mockdb" }));
    build.onLoad({ filter: /.*/, namespace: "mockdb" }, () => ({ contents: mockDb, loader: "js" }));
    build.onResolve({ filter: /^next\/server$/ }, () => ({ path: "mock-next", namespace: "mocknext" }));
    build.onLoad({ filter: /.*/, namespace: "mocknext" }, () => ({ contents: mockNext, loader: "js" }));
  },
};

await esbuild.build({
  entryPoints: [path.join(root, "src/lib/launch-bot-check.test.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile,
  alias: { "@": path.join(root, "src") },
  external: ["node:*"],
  plugins: [aliasDb],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const run = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
