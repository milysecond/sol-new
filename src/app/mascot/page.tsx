import type { Metadata } from "next";
import Link from "next/link";
import { Download, ExternalLink, Github } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { PageTransition } from "@/components/page-transition";
import { pageMeta } from "@/lib/seo";
import { btnSecondary } from "@/lib/ui-buttons";
import { ColourSwatches, type Swatch } from "./swatches";

const GITHUB = "https://github.com/metasal1/sollybot";
const TURNAROUND = "/mascot/sollybot-turnaround.png";
const ICON_SVG = "/mascot/sollybot-icon.svg";
const ICON_PREVIEW = "/mascot/sollybot-icon-preview.png";
const SOLLY_WAVE = "/mascot/solly-wave.png";

export const metadata: Metadata = pageMeta({
  title: "Sollybot — sol.new Mascot",
  description:
    "Meet Sollybot, the official 3D purple kangaroo mascot for sol.new and the Solana ecosystem. Brand bible, turnaround sheet, flat 2D icon, and locked colour palette.",
  path: "/mascot",
  image: "https://sol.new/mascot/sollybot-turnaround.png",
});

const SWATCHES: Swatch[] = [
  { name: "Lavender Coat", hex: "#A98DC5", use: "Body, ears, and tail" },
  { name: "Pale Lilac", hex: "#DACAE4", use: "Muzzle and belly" },
  { name: "Inner-ear Pink", hex: "#EE9FA2", use: "Inner ears and nose" },
  { name: "Deep Ink", hex: "#2B1034", use: "Eyes, nose, and smile" },
  { name: "Solana Violet", hex: "#9945FF", use: "Locked brand accent" },
];

const RULES = [
  "Real kangaroo face",
  "Big rounded ears",
  "Long curved tail",
  "Waving paw hero pose",
  "No visor",
  "No backpack",
];

const EXPRESSIONS = ["Neutral", "Happy", "Curious", "Concerned", "Delighted"];

const pillPrimary =
  "inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[#8D54FF] px-6 font-bold text-white shadow-sm transition hover:bg-[#7C3FF0] active:scale-[0.98]";

const card =
  "rounded-3xl border border-black/10 bg-white p-5 sm:p-7 dark:border-white/10 dark:bg-white/[0.03]";

export default function MascotPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-white text-gray-900 dark:bg-black dark:text-white">
      <Navbar />
      <main className="mx-auto w-full min-w-0 max-w-5xl px-4 pb-28 pt-5 sm:px-6 sm:pb-20 sm:pt-8">
        <PageTransition>
          <header className="sol-spotlight -mx-4 px-4 pb-8 pt-2 sm:-mx-6 sm:px-6 sm:pt-4">
            <div className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:text-left">
              <img
                src={ICON_SVG}
                alt="Sollybot flat 2D kangaroo head icon"
                width={112}
                height={112}
                className="h-24 w-24 shrink-0 sm:h-28 sm:w-28"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-[#8D54FF]">
                  Official mascot
                </p>
                <h1 className="mt-2 text-[clamp(2.2rem,7vw,3.4rem)] font-bold leading-[1.05] tracking-tight">
                  Meet Sollybot
                </h1>
                <p className="mt-3 max-w-2xl text-[1.05rem] leading-relaxed text-gray-600 dark:text-white/70">
                  Sollybot is the 3D evolution of the original purple Solly kangaroo from{" "}
                  <a
                    href="https://starter.sol.new"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#8D54FF] underline-offset-2 hover:underline"
                  >
                    starter.sol.new
                  </a>
                  . She is the official mascot for sol.new and the Solana ecosystem.
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <a
                href={GITHUB}
                target="_blank"
                rel="noopener noreferrer"
                className={pillPrimary}
              >
                <Github className="h-4 w-4" />
                View on GitHub
              </a>
              <a href={TURNAROUND} download="sollybot-turnaround.png" className={btnSecondary}>
                <Download className="h-4 w-4" />
                Turnaround PNG
              </a>
              <a href={ICON_SVG} download="sollybot-icon.svg" className={btnSecondary}>
                <Download className="h-4 w-4" />
                Flat 2D SVG
              </a>
            </div>
          </header>

          <section className="mt-4 space-y-4" aria-labelledby="turnaround-h">
            <div>
              <h2 id="turnaround-h" className="text-2xl font-bold tracking-tight">
                Turnaround sheet
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-white/60">
                Locked Pass 2 brand bible: front waving hero pose, side with kangaroo tail, back
                with no backpack, and five expressions — {EXPRESSIONS.join(", ")}.
              </p>
            </div>
            <figure className="overflow-hidden rounded-3xl border border-black/10 bg-[#F7F4F1] dark:border-white/10">
              <a href={TURNAROUND} target="_blank" rel="noopener noreferrer" className="block">
                <img
                  src={TURNAROUND}
                  alt="Sollybot turnaround sheet: front waving pose, side view with kangaroo tail, back view with no backpack, and Neutral, Happy, Curious, Concerned, and Delighted expressions"
                  width={2400}
                  height={2209}
                  className="h-auto w-full"
                />
              </a>
              <figcaption className="px-4 py-2 text-center text-xs text-gray-500">
                Tap the sheet to open the full-size turnaround.
              </figcaption>
            </figure>
          </section>

          <section className={`${card} mt-8 space-y-5`} aria-labelledby="icon-h">
            <div>
              <h2 id="icon-h" className="text-2xl font-bold tracking-tight">
                Flat 2D icon
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-white/60">
                Simplified kangaroo head for favicons, avatars, and small UI. Shown on light{" "}
                <span className="font-mono text-xs">#FFFFFF</span> and dark{" "}
                <span className="font-mono text-xs">#070A08</span> test tiles.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col items-center rounded-2xl border border-black/10 bg-white px-4 py-8">
                <p className="mb-4 self-start font-mono text-[11px] uppercase tracking-wider text-gray-400">
                  Light · #FFFFFF
                </p>
                <img
                  src={ICON_SVG}
                  alt="Sollybot icon on a white background"
                  width={192}
                  height={192}
                  className="h-40 w-40 sm:h-48 sm:w-48"
                />
              </div>
              <div className="flex flex-col items-center rounded-2xl border border-white/15 bg-[#070A08] px-4 py-8">
                <p className="mb-4 self-start font-mono text-[11px] uppercase tracking-wider text-white/40">
                  Dark · #070A08
                </p>
                <img
                  src={ICON_SVG}
                  alt="Sollybot icon on a dark background"
                  width={192}
                  height={192}
                  className="h-40 w-40 sm:h-48 sm:w-48"
                />
              </div>
            </div>
            <figure className="overflow-hidden rounded-2xl border border-black/10 dark:border-white/10">
              <img
                src={ICON_PREVIEW}
                alt="Sollybot icon preview at 512, 64, and 32 pixels on light and dark grounds"
                width={1600}
                height={980}
                className="h-auto w-full"
              />
            </figure>
            <a href={ICON_SVG} download="sollybot-icon.svg" className={btnSecondary}>
              <Download className="h-4 w-4" />
              Download SVG
            </a>
          </section>

          <section className={`${card} mt-8 space-y-4`} aria-labelledby="palette-h">
            <div>
              <h2 id="palette-h" className="text-2xl font-bold tracking-tight">
                Locked colour palette
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-white/60">
                Tap a swatch to copy the hex code. These five colours are the Sollybot lock.
              </p>
            </div>
            <ColourSwatches swatches={SWATCHES} />
          </section>

          <section className={`${card} mt-8`} aria-labelledby="evolution-h">
            <h2 id="evolution-h" className="text-2xl font-bold tracking-tight">
              Evolution and brand rules
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-white/60">
              Sollybot keeps Solly’s kangaroo identity and drops the starter-kit extras.
            </p>
            <div className="mt-5 grid gap-5 sm:grid-cols-[minmax(0,220px)_1fr] sm:items-start">
              <figure className="overflow-hidden rounded-2xl bg-black">
                <img
                  src={SOLLY_WAVE}
                  alt="Original 2D Solly kangaroo waving, with backpack and visor"
                  width={512}
                  height={512}
                  className="h-auto w-full"
                />
                <figcaption className="px-3 py-2 text-center text-xs text-white/60">
                  Original 2D Solly · starter.sol.new
                </figcaption>
              </figure>
              <div>
                <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-white/40">
                  Locked rules
                </h3>
                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {RULES.map((rule) => (
                    <li
                      key={rule}
                      className="rounded-2xl border border-black/10 px-3 py-2.5 text-sm font-medium dark:border-white/10"
                    >
                      {rule}
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-sm leading-relaxed text-gray-600 dark:text-white/60">
                  Sampled from the original Solly wave. Matte vinyl finish. No visor. No backpack.
                </p>
              </div>
            </div>
          </section>

          <section className="mt-8 flex flex-col items-start gap-3 rounded-3xl border border-[#8D54FF]/25 bg-[#8D54FF]/[0.06] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7">
            <div>
              <h2 className="text-lg font-bold tracking-tight">Brand bible and source files</h2>
              <p className="mt-1 text-sm text-gray-600 dark:text-white/60">
                Turnaround, icon, palette, and usage notes live in the dedicated Sollybot repo.
              </p>
            </div>
            <a
              href={GITHUB}
              target="_blank"
              rel="noopener noreferrer"
              className={pillPrimary}
            >
              View on GitHub
              <ExternalLink className="h-4 w-4" />
            </a>
          </section>

          <p className="mt-8 text-xs text-gray-400 dark:text-white/30">
            New to Solana? Start with{" "}
            <Link href="/starter" className="text-[#8D54FF] hover:underline">
              Solly’s starter path
            </Link>
            .
          </p>
        </PageTransition>
      </main>
    </div>
  );
}
