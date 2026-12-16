"use client";

import { Fragment, useId, useState } from "react";
import { normalizeSocialLink } from "@/lib/social-link-normalize";

/**
 * Shared "Add links:" row of square social icon buttons, in the style of the
 * Meteora launch form. Tapping an icon shows (or hides) the input for that link.
 * Hiding never clears the value, so each form's data model stays intact.
 */

export type SocialLinkKey =
  | "website"
  | "twitter"
  | "telegram"
  | "instagram"
  | "github"
  | "youtube"
  | "tiktok"
  | "discord";

export type SocialLinkField = {
  key: SocialLinkKey;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** When the value is only this prefix (e.g. "https://x.com/"), treat it as empty. */
  emptyPrefix?: string;
};

const LABELS: Record<SocialLinkKey, { label: string; placeholder: string }> = {
  website: { label: "Website", placeholder: "Website URL" },
  twitter: { label: "X", placeholder: "X handle" },
  telegram: { label: "Telegram", placeholder: "Telegram link" },
  instagram: { label: "Instagram", placeholder: "Instagram handle" },
  github: { label: "GitHub", placeholder: "GitHub URL" },
  youtube: { label: "YouTube", placeholder: "YouTube URL" },
  tiktok: { label: "TikTok", placeholder: "TikTok handle" },
  discord: { label: "Discord", placeholder: "Discord invite link" },
};

const URL_KEYS: SocialLinkKey[] = ["website", "github", "youtube", "discord", "telegram"];

function Icon({ k }: { k: SocialLinkKey }) {
  switch (k) {
    case "website":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>;
    case "twitter":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>;
    case "telegram":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>;
    case "instagram":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>;
    case "github":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/></svg>;
    case "youtube":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>;
    case "tiktok":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg>;
    case "discord":
      return <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>;
  }
}

function hasValue(f: SocialLinkField) {
  const v = f.value.trim();
  if (!v) return false;
  if (f.emptyPrefix && v === f.emptyPrefix) return false;
  return true;
}

export function SocialLinksInput({
  fields,
  disabled = false,
  label = "Add links:",
  className = "",
}: {
  fields: SocialLinkField[];
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  const id = useId();
  // Missing entry = follow the value (a link that already has a value is shown open).
  const [open, setOpen] = useState<Partial<Record<SocialLinkKey, boolean>>>({});

  const isOpen = (f: SocialLinkField) => open[f.key] ?? hasValue(f);

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-gray-400 dark:text-white/30">{label}</span>
        {fields.map((f) => {
          const active = isOpen(f);
          const filled = hasValue(f);
          const name = LABELS[f.key].label;
          return (
            <button
              key={f.key}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              aria-controls={`${id}-${f.key}`}
              aria-label={`${active ? "Hide" : "Add"} ${name} link`}
              title={name}
              onClick={() => setOpen((o) => ({ ...o, [f.key]: !active }))}
              className={`relative inline-flex items-center justify-center h-11 w-11 rounded-lg border transition cursor-pointer touch-manipulation disabled:opacity-50 ${
                active
                  ? "bg-orange-500/20 border-orange-400/50 text-orange-400"
                  : "bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-gray-400 dark:text-white/40 hover:text-gray-600 dark:hover:text-white/60"
              }`}
            >
              <Icon k={f.key} />
              {filled && !active && (
                <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-orange-400" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
      {fields.map((f) => {
        if (!isOpen(f)) return null;
        const kind = f.key === "twitter" || f.key === "telegram" ? f.key : null;
        const normalized = kind ? normalizeSocialLink(kind, f.value) : f.value;
        const willChange = kind !== null && normalized !== f.value.trim() && !(f.emptyPrefix && f.value.trim() === f.emptyPrefix);
        const commit = () => {
          if (kind && normalized !== f.value) f.onChange(normalized);
        };
        return (
        <Fragment key={f.key}>
          <input
            key={f.key}
            id={`${id}-${f.key}`}
            type={f.key === "website" ? "url" : "text"}
            inputMode={URL_KEYS.includes(f.key) ? "url" : "text"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-label={LABELS[f.key].label}
            placeholder={f.placeholder ?? LABELS[f.key].placeholder}
            value={f.value}
            onChange={(e) => f.onChange(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
            disabled={disabled}
            className="w-full min-h-[48px] bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-[16px] text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-white/30 focus:outline-none focus:border-orange-400/50 focus:ring-1 focus:ring-orange-400/25 transition disabled:opacity-50"
          />
          {willChange && (
            <p className="-mt-1.5 px-1 text-xs text-gray-500 dark:text-white/50 break-all" aria-live="polite">
              Will be saved as <span className="font-mono text-orange-500 dark:text-orange-400">{normalized || "(empty)"}</span>
            </p>
          )}
        </Fragment>
        );
      })}
    </div>
  );
}
