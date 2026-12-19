// Unit checks for on-chain SPL memo extraction used by sol.new receipts.
import { build } from "esbuild";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import bs58 from "bs58";

const dir = mkdtempSync(join(tmpdir(), "receipt-memo-"));
const outfile = join(dir, "receipt-memo.cjs");
await build({
  entryPoints: ["src/lib/receipt-memo.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile,
  logLevel: "error",
});
const { extractMemo, MEMO_PROGRAM_V1, MEMO_PROGRAM_V2 } = await import(pathToFileURL(outfile).href);

let failures = 0;
function eq(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`}`);
}

const b58 = (s) => bs58.encode(Buffer.from(s, "utf8"));

eq("program ids", `${MEMO_PROGRAM_V1}|${MEMO_PROGRAM_V2}`, "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo|MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

eq(
  "v2 parsed string",
  extractMemo([], [{ programId: MEMO_PROGRAM_V2, program: "spl-memo", parsed: "sol.new tester reward: @priyansh" }]),
  "sol.new tester reward: @priyansh",
);
eq(
  "v1 parsed string (no memo log line)",
  extractMemo(
    [`Program ${MEMO_PROGRAM_V1} invoke [1]`, `Program ${MEMO_PROGRAM_V1} success`],
    [{ programId: MEMO_PROGRAM_V1, program: "spl-memo", parsed: "01a28d2d-78fa-7761-8ed6-24f6b9401315" }],
  ),
  "01a28d2d-78fa-7761-8ed6-24f6b9401315",
);
eq(
  "parsed.info string",
  extractMemo([], [{ programId: MEMO_PROGRAM_V2, parsed: { info: "gift for mum" } }]),
  "gift for mum",
);
eq(
  "raw base58 data",
  extractMemo([], [{ programId: MEMO_PROGRAM_V2, data: b58("paid via sol.new") }]),
  "paid via sol.new",
);
eq(
  "inner instruction memo",
  extractMemo(
    [],
    [{ programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" }],
    [{ index: 0, instructions: [{ programId: MEMO_PROGRAM_V2, data: b58("cpi memo") }] }],
  ),
  "cpi memo",
);
eq(
  "log fallback",
  extractMemo(['Program log: Memo (len 11): "hello \"x\" ok"'], []),
  'hello "x" ok',
);
eq("no memo", extractMemo(["Program 11111111111111111111111111111111 success"], [{ programId: "11111111111111111111111111111111" }]), null);
eq(
  "instruction preferred over duplicate log",
  extractMemo(['Program log: Memo (len 5): "abcde"'], [{ programId: MEMO_PROGRAM_V2, parsed: "abcde" }]),
  "abcde",
);

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all memo checks passed");
