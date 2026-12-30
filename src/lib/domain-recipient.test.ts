import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanAddressInput,
  cleanPastedAddressInput,
  cleanSolanaAddress,
  isValidSolanaAddress,
} from "./solana-address";
import { isDomainRecipient, resolvePaymentRecipient, resolveRecipient } from "./resolve-name";

const ADDRESS = "Fw1ETanDZafof7xEULsnq9UY6o71Tpds89tNwPkWLb1v";

test("typing keeps each dot in domains and subdomains", () => {
  for (const domain of ["bonfida.sol", "test.bonfida.sol", "bonfida.sns", "test.bonfida.sns"]) {
    let value = "";
    for (const ch of domain) {
      value = cleanAddressInput(value + ch);
    }
    assert.equal(value, cleanSolanaAddress(domain), domain);
  }
  assert.equal(cleanAddressInput("bonfida."), "bonfida.");
  assert.equal(cleanAddressInput("test.bonfida."), "test.bonfida.");
  assert.equal(cleanAddressInput("."), ".");
});

test("pasted domains and subdomains are cleaned and kept", () => {
  assert.equal(cleanPastedAddressInput(String.fromCharCode(34) + "Test.Bonfida.sns" + String.fromCharCode(34, 10)), "Test.Bonfida.sns");
  assert.equal(cleanPastedAddressInput(String.fromCharCode(0x200b) + "test.bonfida.sol"), "test.bonfida.sol");
  assert.equal(cleanPastedAddressInput("bonfida."), "bonfida.");
  assert.equal(cleanPastedAddressInput("bonfida.sns."), "bonfida.sns");
});

test("normal addresses and pasted address cleaning still work", async () => {
  assert.equal(cleanAddressInput(ADDRESS), ADDRESS);
  assert.equal(cleanPastedAddressInput('("' + ADDRESS + '").'), ADDRESS);
  assert.equal(cleanPastedAddressInput(ADDRESS + "."), ADDRESS);
  assert.equal(cleanAddressInput("solana:" + ADDRESS + "?amount=1"), ADDRESS);
  assert.equal(cleanAddressInput("https://solscan.io/account/" + ADDRESS), ADDRESS);
  assert.ok(isValidSolanaAddress(ADDRESS + "."));
  assert.equal(isDomainRecipient(ADDRESS), false);
  assert.equal(isDomainRecipient(ADDRESS + "."), false);
  assert.equal(isDomainRecipient("bonfida."), true);

  const ok = await resolvePaymentRecipient(ADDRESS);
  assert.ok(ok.ok);
  if (ok.ok) assert.equal(ok.owner, ADDRESS);
  const bad = await resolvePaymentRecipient("z".repeat(44));
  assert.equal(bad.ok, false);
});

test("payment resolution accepts .sns domains and subdomains and fails closed", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const name = new URL(url, "https://sol.new").searchParams.get("name")!.toLowerCase();
      if (name === "missing.sns") return Response.json({ ok: false, error: "Name not found" }, { status: 404 });
      if (name === "ambiguous.sns") return Response.json({ ok: false, error: "Ambiguous name" }, { status: 409 });
      if (name === "invalid.sns") return Response.json({ ok: true, owner: "nope", domain: name });
      if (name === "mismatch.sns") return Response.json({ ok: true, owner: ADDRESS, domain: "other.sns" });
      if (name === "offline.sns") throw new Error("offline");
      return Response.json({ ok: true, owner: ADDRESS, domain: name, kind: name.endsWith(".sol") ? "sol" : "sns" });
    }) as typeof fetch;

    for (const name of ["bonfida.sns", "test.bonfida.sns", "sub_1.bonfida.sns"]) {
      const r = await resolvePaymentRecipient(' "' + name + '" ');
      assert.ok(r.ok, name);
      if (r.ok) {
        assert.equal(r.owner, ADDRESS);
        assert.equal(r.domain, name);
      }
      assert.ok(calls[calls.length - 1].includes("purpose=send"));
    }

    for (const name of ["missing.sns", "ambiguous.sns", "invalid.sns", "mismatch.sns", "offline.sns", "bonfida.", "a..sns"]) {
      assert.equal((await resolvePaymentRecipient(name)).ok, false, name);
    }

    const before = calls.length;
    for (const name of ["bonfida.sol", "test.bonfida.sol", "BONFIDA.SOL", "solana:bonfida.sol"]) {
      const r = await resolvePaymentRecipient(name);
      assert.equal(r.ok, false, name);
      if (!r.ok) assert.match(r.error, /paused by SNS.*\.sns|paused by SNS/);
    }
    assert.equal(calls.length, before, "paused .sol payments do not need a lookup");

    // Read-only lookups keep using the existing resolver.
    const lookup = await resolveRecipient("bonfida.sol");
    assert.ok(lookup.ok);
    assert.ok(!calls[calls.length - 1].includes("purpose=send"));
  } finally {
    globalThis.fetch = original;
  }
});
