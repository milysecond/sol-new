/**
 * On-chain SPL Memo extraction for sol.new receipts.
 *
 * Handles both memo programs:
 *  - Memo v2: MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr
 *  - Memo v1: Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo
 * and every shape jsonParsed RPC responses use:
 *  - `parsed` as a plain string (the common jsonParsed shape)
 *  - `parsed.info` as a string
 *  - raw base58 `data` (unparsed / inner instructions)
 *  - `Program log: Memo (len N): "..."` log lines (memo v2 only logs its text)
 * Memos invoked as inner instructions (CPI) are included too.
 */
import bs58 from "bs58";

export const MEMO_PROGRAM_V1 = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
export const MEMO_PROGRAM_V2 = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

export interface MemoInstruction {
  programId?: string;
  program?: string;
  data?: string;
  parsed?: unknown;
}

export interface MemoInnerGroup {
  index: number;
  instructions: MemoInstruction[];
}

export function isMemoProgram(programId: string | undefined | null): boolean {
  return programId === MEMO_PROGRAM_V1 || programId === MEMO_PROGRAM_V2;
}

function cleanMemo(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  // Strip NULs / control chars except newline + tab, trim whitespace.
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  return cleaned ? cleaned : null;
}

function decodeBase58Utf8(data: string): string | null {
  try {
    const bytes = bs58.decode(data);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

/** Memo text from a single instruction, or null if it is not a memo instruction. */
export function memoFromInstruction(ix: MemoInstruction): string | null {
  if (!isMemoProgram(ix.programId) && ix.program !== "spl-memo") return null;
  const parsed = ix.parsed;
  if (typeof parsed === "string") return cleanMemo(parsed);
  if (parsed && typeof parsed === "object") {
    const info = (parsed as { info?: unknown }).info;
    if (typeof info === "string") return cleanMemo(info);
    const memo = (parsed as { memo?: unknown }).memo;
    if (typeof memo === "string") return cleanMemo(memo);
  }
  if (typeof ix.data === "string" && ix.data) return cleanMemo(decodeBase58Utf8(ix.data));
  return null;
}

function memosFromLogs(logs: string[] | undefined): string[] {
  const out: string[] = [];
  if (!logs) return out;
  for (let i = 0; i < logs.length; i++) {
    const log = logs[i];
    // Standard memo v2 log: Program log: Memo (len 12): "hello world"
    const m1 = log.match(/^Program log: Memo \(len \d+\): "([\s\S]*)"$/);
    if (m1) {
      const c = cleanMemo(m1[1]);
      if (c) out.push(c);
      continue;
    }
    if (log.startsWith("Program log: Memo")) {
      const m2 = log.match(/"([\s\S]*)"/);
      const c = m2 ? cleanMemo(m2[1]) : null;
      if (c) out.push(c);
      continue;
    }
    // Memo program invoked, text on the following log line.
    if (
      (log.includes(`${MEMO_PROGRAM_V2} invoke`) || log.includes(`${MEMO_PROGRAM_V1} invoke`)) &&
      logs[i + 1]?.startsWith("Program log:")
    ) {
      const m3 = logs[i + 1].match(/"([\s\S]*)"/);
      const c = m3 ? cleanMemo(m3[1]) : null;
      if (c) out.push(c);
    }
  }
  return out;
}

/**
 * All memo strings on a transaction, in instruction order, de-duplicated.
 */
export function extractMemos(
  logs: string[] | undefined,
  instructions: MemoInstruction[] | undefined,
  innerInstructions?: MemoInnerGroup[] | null,
): string[] {
  const found: string[] = [];
  const top = instructions ?? [];
  const innerByIndex = new Map<number, MemoInstruction[]>();
  for (const g of innerInstructions ?? []) {
    innerByIndex.set(g.index, [...(innerByIndex.get(g.index) ?? []), ...(g.instructions ?? [])]);
  }

  top.forEach((ix, i) => {
    const m = memoFromInstruction(ix);
    if (m) found.push(m);
    for (const inner of innerByIndex.get(i) ?? []) {
      const im = memoFromInstruction(inner);
      if (im) found.push(im);
    }
  });
  // Inner groups whose parent index is out of range (defensive).
  for (const [idx, list] of innerByIndex) {
    if (idx < top.length) continue;
    for (const inner of list) {
      const im = memoFromInstruction(inner);
      if (im) found.push(im);
    }
  }

  if (found.length === 0) found.push(...memosFromLogs(logs));

  const seen = new Set<string>();
  return found.filter((m) => (seen.has(m) ? false : (seen.add(m), true)));
}

/** Single memo string for receipts (multiple memos joined by a newline). */
export function extractMemo(
  logs: string[] | undefined,
  instructions: MemoInstruction[] | undefined,
  innerInstructions?: MemoInnerGroup[] | null,
): string | null {
  const memos = extractMemos(logs, instructions, innerInstructions);
  return memos.length ? memos.join("\n") : null;
}
