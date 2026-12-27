"use client";

/** Official sol.new socials — next to theme toggle */
export const SOCIAL_X = "https://x.com/soldotnew";
export const SOCIAL_TG = "https://t.me/soldotnew";
export const SOCIAL_TIKTOK = "https://www.tiktok.com/@soldotnew";

function XIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z" />
    </svg>
  );
}

function TgIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </svg>
  );
}


function TikTokIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15.3a6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.73a8.19 8.19 0 0 0 4.76 1.52V6.79a4.85 4.85 0 0 1-1-.1z" />
    </svg>
  );
}

const btn =
  "p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-500 dark:text-white/40 hover:text-gray-900 dark:hover:text-white/70 hover:bg-black/5 dark:hover:bg-white/5 transition touch-manipulation";

/** Compact X + Telegram + TikTok icons for the navbar (beside theme toggle). */
export function SocialLinks({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
      <a
        href={SOCIAL_X}
        target="_blank"
        rel="noopener noreferrer"
        className={btn}
        title="sol.new on X"
        aria-label="sol.new on X"
      >
        <XIcon />
      </a>
      <a
        href={SOCIAL_TG}
        target="_blank"
        rel="noopener noreferrer"
        className={btn}
        title="sol.new on Telegram"
        aria-label="sol.new on Telegram"
      >
        <TgIcon />
      </a>
      <a
        href={SOCIAL_TIKTOK}
        target="_blank"
        rel="noopener noreferrer"
        className={btn}
        title="TikTok"
        aria-label="TikTok"
      >
        <TikTokIcon />
      </a>
    </div>
  );
}
