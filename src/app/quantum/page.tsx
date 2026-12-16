import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { btnPrimary, btnSecondary } from "@/lib/ui-buttons";

const card =
  "rounded-3xl border border-black/10 bg-white p-5 sm:p-7 dark:border-white/10 dark:bg-white/[0.03]";
const text = "mt-2 text-[1.05rem] leading-relaxed text-gray-700 dark:text-white/75";

const SECTIONS: { emoji: string; title: string; body: ReactNode }[] = [
  {
    emoji: "🔑",
    title: "What's a passkey?",
    body: (
      <>
        A passkey is the new way to log in without a password. Your phone or password app keeps a secret key. The website
        keeps a matching lock. To log in, your key proves it fits the lock, and you just use your face, fingerprint or
        PIN.
      </>
    ),
  },
  {
    emoji: "🛡️",
    title: "Is it safe from quantum computers?",
    body: (
      <>
        Not yet. A big enough quantum computer could one day work out your secret key from the lock. But no computer like
        that exists today. And passkeys still beat passwords, because nobody can trick you into typing one into a fake
        site, and there&apos;s nothing to reuse.
      </>
    ),
  },
  {
    emoji: "✨",
    title: "What's being done?",
    body: (
      <>
        New locks that quantum computers can&apos;t pick have already been made official. They&apos;re much bigger, so
        phones, apps and websites need to make room for them. A few password apps already support them, and others plan to. When your apps are ready, they&apos;ll move you over. You&apos;ll just set up a new passkey, the
        same way you made your first one.
      </>
    ),
  },
  {
    emoji: "🟣",
    title: "What about Solana and my wallet?",
    body: (
      <>
        Solana wallets use the same kind of key, so the same future risk applies. One difference: your wallet address{" "}
        <em>is</em> the lock, so anyone can see it. Solana has a plan to add quantum-safe backup keys, aiming for early
        2027. Nothing needs to change today.
      </>
    ),
  },
  {
    emoji: "✅",
    title: "What should I do?",
    body: (
      <>
        Nothing scary. Keep using passkeys wherever you can, and keep your phone and apps updated. When it&apos;s time, your apps will help you switch.
      </>
    ),
  },
];

const SOURCES: [string, string][] = [
  ["NIST FIPS 204, Module-Lattice-Based Digital Signature Standard (13 Aug 2024)", "https://csrc.nist.gov/pubs/fips/204/final"],
  ["W3C Web Authentication Level 3 (Recommendation, 25 Aug 2026)", "https://www.w3.org/TR/webauthn-3/"],
  ["W3C Web Authentication Level 4 (First Public Working Draft, 15 Sep 2026)", "https://www.w3.org/TR/webauthn-4/"],
  ["W3C WebAuthn issue #2521: recommended pubKeyCredParams algorithms", "https://github.com/w3c/webauthn/issues/2521"],
  ["W3C WebAuthn PR #2437: Support Algorithm Migration", "https://github.com/w3c/webauthn/pull/2437"],
  ["IANA COSE Algorithms registry", "https://www.iana.org/assignments/cose/cose.xhtml#algorithms"],
  ["RFC 9964: ML-DSA for JOSE and COSE (May 2026)", "https://www.rfc-editor.org/rfc/rfc9964.html"],
  ["FIDO Alliance: Why passkeys remain essential as cryptography evolves (14 Dec 2026)", "https://fidoalliance.org/why-passkeys-remain-essential-as-cryptography-evolves/"],
  ["passkeys.dev: credential manager algorithm support", "https://passkeys.dev/docs/reference/credential-managers/alg-support/"],
  ["Solana docs: accounts and addresses", "https://solana.com/docs/core/accounts"],
  ["Solana Foundation: Solana is going post-quantum (3 Dec 2026)", "https://solana.com/news/solana-is-going-post-quantum"],
  ["Anza: Solana's post-quantum path in the AI era (3 Dec 2026)", "https://www.anza.xyz/blog/solanas-post-quantum-path-in-the-ai-era"],
  ["Blueshift: Solana Winternitz Vault", "https://github.com/blueshift-gg/solana-winternitz-vault"],
];

function CompareRow({ label, today, next }: { label: string; today: string; next: string }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-3 sm:grid-cols-[7rem_1fr]">
      <span className="text-sm font-semibold text-gray-700 dark:text-white/75">{label}</span>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col items-center gap-2 rounded-2xl bg-black/[0.03] px-2 py-3 dark:bg-white/[0.05]">
          <div className="flex h-24 w-full items-end justify-center">
            <div className={today + " rounded-md bg-gray-400 dark:bg-white/40"} aria-hidden />
          </div>
          <span className="text-xs font-medium text-gray-600 dark:text-white/60">Today</span>
        </div>
        <div className="flex min-w-0 flex-col items-center gap-2 rounded-2xl bg-purple-500/[0.07] px-2 py-3 dark:bg-purple-400/[0.1]">
          <div className="flex h-24 w-full items-end justify-center">
            <div className={next + " max-w-full rounded-md bg-purple-500 dark:bg-purple-400"} aria-hidden />
          </div>
          <span className="text-xs font-semibold text-purple-700 dark:text-purple-300">New quantum-safe</span>
        </div>
      </div>
    </div>
  );
}

export default function QuantumPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-zinc-50 text-gray-900 dark:bg-black dark:text-white">
      <Navbar />
      <main className="mx-auto w-full min-w-0 max-w-2xl px-4 pb-28 pt-5 sm:px-6 sm:pb-20 sm:pt-8">
        <PageTransition>
          <header className="px-1 pt-2 text-center sm:pt-4">
            <div className="text-6xl leading-none sm:text-7xl" aria-hidden>
              🔐
            </div>
            <h1 className="mt-4 text-[clamp(2rem,7vw,3rem)] font-bold leading-[1.08] tracking-tight">
              Are passkeys safe from <span className="text-purple-600 dark:text-purple-400">quantum computers</span>?
            </h1>
          </header>

          <section
            aria-labelledby="tldr"
            className="mt-6 rounded-3xl border border-purple-500/25 bg-gradient-to-br from-purple-500/[0.14] via-purple-500/[0.05] to-transparent p-5 sm:p-7"
          >
            <p id="tldr" className="text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-purple-700 dark:text-purple-300">
              The short answer
            </p>
            <p className="mt-2 text-xl font-bold leading-snug sm:text-2xl">Not yet. But you&apos;re safe today.</p>
            <p className="mt-2 text-[1.05rem] leading-relaxed text-gray-700 dark:text-white/75">
              No quantum computer can break a passkey right now. Passkeys are still much safer than passwords, and safer
              locks are already on the way.
            </p>
          </section>

          <div className="mt-5 space-y-4">
            {SECTIONS.slice(0, 2).map((s, i) => (
              <Section key={s.title} n={i + 1} {...s} />
            ))}

            <section className={card} aria-labelledby="size-h">
              <div className="text-5xl leading-none" aria-hidden>
                📦
              </div>
              <h2 id="size-h" className="mt-4 text-2xl font-bold tracking-tight">
                The catch: the new locks are bigger
              </h2>
              <p className={text}>The new quantum-safe locks and their signatures take up much more space than today&apos;s.</p>
              <div className="mt-6 space-y-3">
                <CompareRow label="The lock" today="h-4 w-4" next="h-[4.5rem] w-[4.5rem]" />
                <CompareRow label="The signature" today="h-4 w-4" next="h-24 w-24" />
              </div>
              <p className="mt-3 text-center text-sm text-gray-500 dark:text-white/50">
                Not to scale. The new ones are many times bigger. Exact sizes are in &quot;For the nerds&quot; below.
              </p>
            </section>

            {SECTIONS.slice(2).map((s, i) => (
              <Section key={s.title} n={i + 3} {...s} />
            ))}
          </div>

          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Link href="/wallet" className={btnPrimary}>
              Open wallet
            </Link>
            <Link href="/dir" className={btnSecondary}>
              All pages
            </Link>
          </div>

          <details className={`${card} group mt-8`}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-lg font-bold [&::-webkit-details-marker]:hidden">
              <span>🤓 For the nerds</span>
              <ChevronDown className="shrink-0 transition group-open:rotate-180" size={22} aria-hidden />
            </summary>
            <div className="mt-4 space-y-4 text-[0.95rem] leading-relaxed text-gray-700 dark:text-white/75">
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Passkeys today</h3>
                <p className="mt-1">
                  Passkeys sign logins with elliptic-curve keys, usually P-256 (ES256, COSE -7) and occasionally Ed25519
                  (EdDSA, COSE -8). A large enough quantum computer running Shor&apos;s algorithm could derive the private
                  key from the public key the site stores. The public key isn&apos;t published, but it can leak in a
                  database breach and is sent at registration. No cryptographically relevant quantum computer exists yet.
                </p>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">ML-DSA</h3>
                <p className="mt-1">
                  ML-DSA (Module-Lattice-Based Digital Signature Algorithm) is NIST&apos;s post-quantum signature
                  standard, FIPS 204, published 13 August 2024. It is derived from CRYSTALS-Dilithium. It relies on
                  lattice problems, which Shor&apos;s algorithm does not solve. NIST says it is believed to be secure
                  against large-scale quantum computers.
                </p>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Sizes</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  <li>ML-DSA-44: public key 1,312 bytes, signature 2,420 bytes (FIPS 204, Table 2).</li>
                  <li>P-256 public key: 33 bytes compressed, 65 bytes uncompressed (WebAuthn stores uncompressed points).</li>
                  <li>P-256 signature: 64 bytes raw (r‖s); WebAuthn uses ASN.1 DER, whose length varies, often 70–72 bytes.</li>
                  <li>Ed25519: public key 32 bytes, signature 64 bytes.</li>
                </ul>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Standards status</h3>
                <p className="mt-1">
                  RFC 9964 (May 2026) registered COSE algorithm IDs ML-DSA-44 (-48), ML-DSA-65 (-49) and ML-DSA-87 (-50).
                  WebAuthn Level 3 (REC, 25 Aug 2026) and Level 4 (FPWD, 15 Sep 2026) don&apos;t mention ML-DSA and still
                  recommend EdDSA (-8), ES256 (-7) and RS256 (-257). Open W3C items include ML-DSA test vectors (#2393),
                  algorithm migration during sign-in (PR #2437) and recommended algorithms (#2521, Dec 2026). On 14 Dec
                  2026 the FIDO Alliance said it is accelerating crypto-agility work with W3C. passkeys.dev (8 Dec 2026)
                  lists Dashlane supporting ML-DSA-44/65 and 1Password in beta; Apple Passwords, Google Password Manager
                  and Samsung Pass don&apos;t support them yet.
                </p>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Solana</h3>
                <p className="mt-1">
                  Solana wallets sign with Ed25519, and a wallet address is its 32-byte Ed25519 public key (or a PDA).
                  Blueshift&apos;s Winternitz Vault protects SOL with hash-based one-time signatures. On 3 Dec 2026 the
                  Solana Foundation said core developers target 31 March 2027 for post-quantum asset security on mainnet,
                  via pre-registered recovery keys under schemes including ML-DSA-44. Transaction v1 (15 Sep 2026) raised
                  the transaction size limit from 1,232 to 4,096 bytes. Seed-phrase wallets can prove ownership after a
                  curve break with Ed25519-PoKoS.
                </p>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Sources</h3>
                <ul className="mt-2 flex flex-col gap-2">
                  {SOURCES.map(([label, href]) => (
                    <li key={href}>
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-black/10 bg-black/[0.03] px-4 py-2 text-sm font-medium text-gray-800 transition hover:bg-black/[0.07] dark:border-white/15 dark:bg-white/[0.05] dark:text-white/85 dark:hover:bg-white/[0.1]"
                      >
                        <span className="min-w-0 whitespace-normal break-words">{label}</span>
                        <ArrowUpRight size={16} className="shrink-0" aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </details>
        </PageTransition>
      </main>
    </div>
  );
}

function Section({ n, emoji, title, body }: { n: number; emoji: string; title: string; body: ReactNode }) {
  return (
    <section className={card} aria-labelledby={`s${n}`}>
      <div className="text-5xl leading-none" aria-hidden>
        {emoji}
      </div>
      <h2 id={`s${n}`} className="mt-4 text-2xl font-bold tracking-tight">
        {title}
      </h2>
      <p className={text}>{body}</p>
    </section>
  );
}
