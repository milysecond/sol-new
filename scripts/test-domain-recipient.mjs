/** Offline tests for domain entry and recipient resolution. No transactions are sent. */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = require("esbuild");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "domain-recipient-test-"));
const outfile = path.join(dir, "test.mjs");

const mockSdk = "export async function resolve(connection, name) { return globalThis.__mockSns(name); }";
const mockAns = "export async function getDomainKey(domain) { return { pubkey: domain }; }";

try {
  await esbuild.build({
    stdin: {
      contents: 'import "./src/lib/domain-recipient.test.ts"; import "./src/lib/domain-resolve-api.test.ts";',
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    alias: { "@": path.join(root, "src") },
    external: ["node:*", "@solana/web3.js"],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    plugins: [{
      name: "mock-name-services",
      setup(build) {
        build.onResolve({ filter: /^next\/server$|^@bonfida\/spl-name-service$|^@onsol\/tldparser$|^@\/lib\/rpc-server$|^@solana\/web3\.js$/ }, (args) => {
          if (args.path === "@solana/web3.js") {
            return { path: "web3-mock", namespace: "mock" };
          }
          return { path: args.path, namespace: "mock" };
        });
        build.onLoad({ filter: /.*/, namespace: "mock" }, (args) => {
          if (args.path === "next/server") return { contents: "export class NextRequest extends Request { constructor(...args) { super(...args); this.nextUrl = new URL(this.url); } } export const NextResponse = { json: (body, init) => Response.json(body, init) };", loader: "js" };
          if (args.path === "@bonfida/spl-name-service") return { contents: mockSdk, loader: "js" };
          if (args.path === "@onsol/tldparser") return { contents: mockAns, loader: "js" };
          if (args.path === "@/lib/rpc-server") return { contents: 'export function mainnetRpcUrl(){ return "https://rpc.invalid"; }', loader: "js" };
          const actual = JSON.stringify(require.resolve("@solana/web3.js"));
          return {
            contents: 'import * as real from ' + actual + '; export const PublicKey = real.PublicKey; export class Connection extends real.Connection { async getAccountInfo(key) { return globalThis.__mockAns(key); } }',
            loader: "js",
            resolveDir: root,
          };
        });
      },
    }],
    nodePaths: [path.join(root, "node_modules")],
    logLevel: "warning",
  });
  // Run from the repo so external modules resolve from its node_modules.
  fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir");
  const run = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit", env: process.env, cwd: root });
  process.exitCode = run.status ?? 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
