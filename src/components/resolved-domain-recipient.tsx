"use client";

import { useEffect, useState } from "react";
import { isDomainRecipient, resolvePaymentRecipient } from "@/lib/resolve-name";

type Result = { input: string; owner?: string; domain?: string; error?: string };

/** Resolve a domain entered in a recipient field. Plain addresses pass through unchanged. */
export function useResolvedDomainRecipient(input: string) {
  const isDomain = isDomainRecipient(input);
  const [result, setResult] = useState<Result | null>(null);
  const [previousInput, setPreviousInput] = useState(input);
  if (previousInput !== input) {
    setPreviousInput(input);
    setResult(null);
  }

  useEffect(() => {
    if (!isDomain) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void resolvePaymentRecipient(input).then((r) => {
        if (cancelled) return;
        setResult(
          r.ok
            ? { input, owner: r.owner, domain: r.domain || r.input.toLowerCase() }
            : { input, error: r.error },
        );
      });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [input, isDomain]);

  const current = isDomain && result?.input === input ? result : null;
  const address = isDomain ? current?.owner ?? "" : input;

  /** Re-check a domain immediately before sending; never send to an address the user didn't see. */
  const confirmAddress = async (): Promise<string> => {
    if (!isDomain) return input.trim();
    if (!current?.owner) throw new Error(current?.error || "Wait for the domain to resolve before sending");
    const r = await resolvePaymentRecipient(input);
    if (!r.ok) {
      setResult({ input, error: r.error });
      throw new Error(r.error);
    }
    if (r.owner !== current.owner) {
      setResult({ input, owner: r.owner, domain: r.domain || r.input.toLowerCase() });
      throw new Error("This domain now points to a different address. Check the recipient and try again.");
    }
    return r.owner;
  };

  return {
    isDomain,
    address,
    domain: current?.domain,
    error: current?.error,
    resolving: isDomain && !current,
    confirmAddress,
  };
}

export function ResolvedDomainRecipient({
  resolution,
}: {
  resolution: Pick<ReturnType<typeof useResolvedDomainRecipient>, "isDomain" | "address" | "domain" | "error" | "resolving">;
}) {
  if (!resolution.isDomain) return null;
  if (resolution.resolving) return <p className="text-xs text-gray-500 mt-1">Resolving domain…</p>;
  if (resolution.error)
    return (
      <p role="alert" className="text-xs text-red-500 mt-1">
        {resolution.error}
      </p>
    );
  return (
    <p className="text-xs text-green-600 dark:text-green-400 mt-1 font-mono break-all">
      {resolution.domain} → {resolution.address}
    </p>
  );
}
