import Link from "next/link";
import { ArrowUpRight, Atom, KeyRound, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { btnPrimary, btnSecondary } from "@/lib/ui-buttons";

const card = "rounded-2xl border border-black/10 bg-white p-4 sm:p-6 dark:border-white/10 dark:bg-white/[0.03]";
const body = "text-[0.98rem] leading-relaxed text-gray-700 dark:text-white/75";
const pill =
  "inline-flex min-h-11 cursor-pointer items-center rounded-full border border-black/10 bg-white/80 px-4 text-sm font-medium text-gray-800 transition hover:bg-white dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:hover:bg-white/[0.12]";

const SECTIONS: [string, string][] = [
  ["q1", "1 · Passkeys today"],
  ["q2", "2 · The fix"],
  ["q3", "3 · What is ML-DSA"],
  ["q4", "4 · The size trade-off"],
  ["q5", "5 · Solana"],
];

type Row = { label: string; bytes: number; pq?: boolean; note?: string };

const PUB_KEYS: Row[] = [
  { label: "Ed25519", bytes: 32, note: "Solana wallets" },
  { label: "P-256, compressed", bytes: 33 },
  { label: "P-256, uncompressed", bytes: 65, note: "as stored in a WebAuthn COSE key" },
  { label: "ML-DSA-44", bytes: 1312, pq: true },
];

const SIGS: Row[] = [
  { label: "Ed25519", bytes: 64, note: "Solana transactions" },
  { label: "P-256, raw r‖s", bytes: 64 },
  { label: "P-256, DER (WebAuthn)", bytes: 72, note: "length varies, often 70–72" },
  { label: "ML-DSA-44", bytes: 2420, pq: true },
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

function Step({ n, title, id }: { n: string; title: string; id: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span
        aria-hidden
        className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-purple-500/10 text-sm font-bold text-purple-600 dark:bg-purple-400/15 dark:text-purple-300"
      >
        {n}
      </span>
      <h2 id={id} className="min-w-0 text-xl font-bold tracking-tight sm:text-2xl">
        {title}
      </h2>
    </div>
  );
}

function Bars({ title, rows }: { title: string; rows: Row[] }) {
  const max = Math.max(...rows.map((r) => r.bytes));
  return (
    <div className="min-w-0">
      <h3 className="text-base font-bold">{title}</h3>
      <ul className="mt-3 space-y-3">
        {rows.map((r) => (
          <li key={r.label} className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 font-medium">
                {r.label}
                {r.note ? <span className="block text-xs font-normal text-gray-500 dark:text-white/50">{r.note}</span> : null}
              </span>
              <span className="shrink-0 tabular-nums font-semibold">{r.bytes.toLocaleString("en-US")} B</span>
            </div>
            <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10" aria-hidden>
              <div
                className={`h-full min-w-[3px] rounded-full ${r.pq ? "bg-purple-500 dark:bg-purple-400" : "bg-gray-400 dark:bg-white/40"}`}
                style={{ width: `${(r.bytes / max) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function QuantumPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-zinc-50 text-gray-900 dark:bg-black dark:text-white">
      <Navbar />
      <main className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-28 pt-5 sm:px-6 sm:pb-20 sm:pt-8">
        <PageTransition>
          <header className="relative overflow-hidden rounded-3xl border border-purple-500/20 bg-gradient-to-br from-purple-500/[0.12] via-purple-500/[0.04] to-transparent p-5 sm:p-8">
            <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-purple-500/20 blur-3xl" />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/25 bg-white/70 px-3 py-1 text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-purple-700 dark:bg-black/30 dark:text-purple-300">
              <Atom size={13} strokeWidth={2.25} aria-hidden />
              Passkeys · quantum · ML-DSA
            </span>
            <h1 className="mt-4 text-[clamp(2rem,7vw,3.2rem)] font-bold leading-[1.05] tracking-tight">
              Are passkeys <span className="text-purple-600 dark:text-purple-400">quantum resistant</span>?
            </h1>
            <p className="mt-3 max-w-[36em] text-lg font-medium leading-snug sm:text-xl">
              Not yet. Here&apos;s why, what ML-DSA is, and why it matters for Solana too.
            </p>
            <p className="mt-2 max-w-[38em] text-[0.98rem] leading-snug text-gray-600 dark:text-white/65">
              In short: today&apos;s passkeys use math that a big enough quantum computer could break. No such machine
              exists yet, and passkeys are still much safer than passwords. The replacement, ML-DSA, is already a standard.
            </p>
            <nav aria-label="On this page">
              <ul className="mt-5 flex flex-wrap gap-2">
                {SECTIONS.map(([id, label]) => (
                  <li key={id}>
                    <a href={`#${id}`} className={pill}>
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </header>

          <section id="q1" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="q1-h">
            <Step n="1" title="Passkeys today: not quantum resistant" id="q1-h" />
            <div className={`space-y-3 ${body}`}>
              <p>
                A passkey is a pair of keys. Your device or password manager keeps the <strong>private key</strong> secret.
                The website keeps the matching <strong>public key</strong>. When you log in, your device signs a one-time
                challenge, and the site checks that signature with the public key.
              </p>
              <p>
                Almost all passkeys sign with elliptic-curve math: usually <strong>P-256</strong> (the algorithm called
                ES256), and occasionally <strong>Ed25519</strong> (EdDSA). WebAuthn still recommends that sites accept
                EdDSA, ES256 and RS256.
              </p>
              <p>
                <strong>Shor&apos;s algorithm</strong> is a quantum method that solves the math behind these curves. A large
                enough quantum computer could use the public key to work out the private key, then sign logins as you.
              </p>
              <p>
                One small plus for passkeys: the public key isn&apos;t published. It sits with the website, though it can
                leak if that database is breached, and it is sent when the passkey is created.
              </p>
            </div>
            <div className="mt-4 flex items-start gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.08] p-3.5">
              <ShieldCheck className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" size={20} aria-hidden />
              <p className="text-[0.95rem] leading-snug">
                <strong>No need to panic.</strong> No quantum computer that can do this exists today. Passkeys also beat
                passwords where it hurts most: they can&apos;t be phished, guessed or reused across sites. The FIDO
                Alliance still recommends using passkeys.
              </p>
            </div>
          </section>

          <section id="q2" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="q2-h">
            <Step n="2" title="The fix is on its way, and partly here" id="q2-h" />
            <div className={`space-y-3 ${body}`}>
              <p>
                The identifiers that let a passkey say &quot;this key is ML-DSA&quot; are already registered. RFC 9964
                (May 2026) added <strong>ML-DSA-44 (-48)</strong>, <strong>ML-DSA-65 (-49)</strong> and{" "}
                <strong>ML-DSA-87 (-50)</strong> to the IANA COSE registry that WebAuthn uses.
              </p>
              <p>
                The WebAuthn spec itself hasn&apos;t caught up yet. Level 3 (August 2026) and the Level 4 draft (September
                2026) don&apos;t mention ML-DSA. The W3C WebAuthn group has open post-quantum work, including ML-DSA test
                vectors, a proposal to migrate algorithms during sign-in, and a December 2026 discussion about
                recommending ML-DSA to websites.
              </p>
              <p>
                On 14 December 2026 the FIDO Alliance said it is speeding up work with W3C on{" "}
                <strong>crypto-agility</strong>: letting passkeys move to new algorithms without breaking everything.
              </p>
              <p>
                Some password managers are early. passkeys.dev (updated 8 December 2026) lists Dashlane as supporting
                ML-DSA-44 and ML-DSA-65, and 1Password as beta. Apple Passwords, Google Password Manager and Samsung Pass
                don&apos;t support them yet.
              </p>
              <p>
                <strong>What you&apos;ll do:</strong> nothing hard. When your provider and the sites you use support it,
                you create a new passkey, the same way you made your current one. Migration features being discussed aim
                to make even that step quiet.
              </p>
            </div>
          </section>

          <section id="q3" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="q3-h">
            <Step n="3" title="What is ML-DSA?" id="q3-h" />
            <div className={`space-y-3 ${body}`}>
              <p>
                <strong>ML-DSA</strong> stands for <strong>Module-Lattice-Based Digital Signature Algorithm</strong>. It is
                NIST&apos;s post-quantum signature standard, <strong>FIPS 204</strong>, published on 13 August 2024. It
                comes from an earlier design called <strong>CRYSTALS-Dilithium</strong>.
              </p>
              <p>
                It comes in three strengths: ML-DSA-44, ML-DSA-65 and ML-DSA-87. Bigger numbers mean more security and
                bigger keys.
              </p>
              <p>
                <strong>Why lattices?</strong> Think of a lattice as a grid of points in hundreds of dimensions. ML-DSA
                relies on problems like finding a short path between grid points, which is easy to check but very hard to
                solve. Shor&apos;s algorithm breaks the factoring and elliptic-curve problems behind today&apos;s keys. It
                doesn&apos;t solve these lattice problems. NIST says ML-DSA is believed to stay secure even against a
                large-scale quantum computer.
              </p>
            </div>
          </section>

          <section id="q4" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="q4-h">
            <Step n="4" title="The trade-off: size" id="q4-h" />
            <p className={body}>
              Post-quantum safety costs space. An ML-DSA-44 public key is <strong>1,312 bytes</strong> and a signature is{" "}
              <strong>2,420 bytes</strong>. P-256 keys and signatures are tens of bytes. Devices, browsers, password
              managers and servers all have to store and send the bigger data.
            </p>
            <div className="mt-5 grid gap-6 sm:grid-cols-2">
              <Bars title="Public key size" rows={PUB_KEYS} />
              <Bars title="Signature size" rows={SIGS} />
            </div>
            <p className="mt-4 text-sm leading-snug text-gray-500 dark:text-white/50">
              P-256 public keys are 33 bytes compressed or 65 bytes uncompressed (a 1-byte prefix plus the coordinates).
              A raw P-256 signature is 64 bytes; WebAuthn sends it DER-encoded, often about 70–72 bytes. ML-DSA sizes are
              from FIPS 204, Table 2.
            </p>
          </section>

          <section id="q5" className={`${card} mt-5 scroll-mt-20`} aria-labelledby="q5-h">
            <Step n="5" title="Solana has the same kind of risk" id="q5-h" />
            <div className={`space-y-3 ${body}`}>
              <p>
                Solana wallets sign transactions with <strong>Ed25519</strong>, another elliptic-curve signature. A big
                enough quantum computer running Shor&apos;s algorithm could break it too.
              </p>
              <p>
                There&apos;s a twist: on Solana, <strong>your wallet address is your public key</strong> (a 32-byte
                Ed25519 public key). Anyone who knows your address knows your public key. Passkey public keys, by
                contrast, are kept by the website.
              </p>
              <p>Real work is under way:</p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  <strong>Winternitz vaults.</strong> Blueshift&apos;s open-source Solana Winternitz Vault protects SOL
                  with Winternitz one-time signatures, which rely on hashes instead of curves.
                </li>
                <li>
                  <strong>A mainnet target.</strong> On 3 December 2026 the Solana Foundation said core developers are
                  targeting <strong>31 March 2027</strong> for post-quantum asset security on mainnet, using recovery keys
                  that users pre-register under several post-quantum schemes, including ML-DSA-44.
                </li>
                <li>
                  <strong>Bigger transactions.</strong> Solana&apos;s transaction v1 format (live since 15 September 2026)
                  raised the transaction size limit from 1,232 to 4,096 bytes, enough for smaller post-quantum signatures.
                </li>
                <li>
                  <strong>Seed phrases help.</strong> The Foundation says owners with seed-phrase wallets can still prove
                  ownership after a curve break, using a zero-knowledge proof called Ed25519-PoKoS.
                </li>
              </ul>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/wallet" className={btnPrimary}>
                <KeyRound size={18} aria-hidden />
                Open wallet
              </Link>
              <Link href="/dir" className={btnSecondary}>
                All pages
              </Link>
            </div>
          </section>

          <section className={`${card} mt-5`} aria-labelledby="src-h">
            <h2 id="src-h" className="text-lg font-bold tracking-tight">
              Sources
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-white/50">Checked 16 December 2026.</p>
            <ul className="mt-3 flex flex-col gap-2">
              {SOURCES.map(([label, href]) => (
                <li key={href}>
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-black/10 bg-black/[0.03] px-4 py-2 text-left text-sm font-medium text-gray-800 transition hover:bg-black/[0.07] dark:border-white/15 dark:bg-white/[0.05] dark:text-white/85 dark:hover:bg-white/[0.1]"
                  >
                    <span className="min-w-0 whitespace-normal break-words">{label}</span>
                    <ArrowUpRight size={16} className="shrink-0" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </PageTransition>
      </main>
    </div>
  );
}
