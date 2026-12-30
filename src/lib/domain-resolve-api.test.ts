import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { GET } from "@/app/api/resolve/route";

const SNS = "Fw1ETanDZafof7xEULsnq9UY6o71Tpds89tNwPkWLb1v";
const ANS = "GaxVqiQyJKQDRu6H4pfy9V6Xq19pHGr6HQKDQDv911Y4";

test("resolve API blocks .sol payments, resolves SNS subdomains, and keeps existing fallbacks", async () => {
  const g = globalThis as unknown as {
    __mockSns: (name: string) => Promise<PublicKey>;
    __mockAns: (key: string) => Promise<unknown>;
  };
  g.__mockSns = async (name) => {
    if (name === "bonfida" || name === "test.bonfida") return new PublicKey(SNS);
    throw new Error("not found");
  };
  g.__mockAns = async (key) => {
    if (key.startsWith("fallback.")) {
      const data = Buffer.alloc(72);
      Buffer.from(new PublicKey(ANS).toBytes()).copy(data, 40);
      return { data };
    }
    return null;
  };

  const call = async (name: string, send = false) => {
    const req = new NextRequest("https://sol.new/api/resolve?name=" + encodeURIComponent(name) + (send ? "&purpose=send" : ""));
    const res = await GET(req);
    const body = (await res.json()) as { ok: boolean; owner?: string; error?: string };
    return { status: res.status, body };
  };

  for (const name of ["bonfida.sns", "test.bonfida.sns"]) {
    const r = await call(name, true);
    assert.equal(r.status, 200);
    assert.equal(r.body.owner, SNS);
  }

  const paused = await call("bonfida.sol", true);
  assert.equal(paused.status, 409);
  assert.equal(paused.body.ok, false);
  assert.match(paused.body.error ?? "", /bonfida\.sns/);

  assert.equal((await call("bonfida.sol")).body.owner, SNS);
  assert.equal((await call("fallback.sol")).body.owner, ANS);

  const fallback = await call("fallback.sns", true);
  assert.equal(fallback.body.owner, ANS);
  assert.equal((await call("fallback.bonk", true)).body.owner, ANS);

  const missing = await call("missing.sns", true);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.ok, false);

  assert.equal((await call(SNS, true)).body.owner, SNS);
});
