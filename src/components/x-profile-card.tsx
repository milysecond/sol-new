"use client";

import { useState } from "react";
import { BadgeCheck, UserX } from "lucide-react";
import { Spinner } from "@/components/spinner";

export type XProfilePreview = {
  id: string | null;
  screenName: string;
  name: string;
  avatarUrl: string | null;
  verified: boolean;
  verifiedType: string | null;
  followers: number | null;
};

export type XLookupState =
  | { kind: "idle" }
  | { kind: "loading"; handle: string }
  | { kind: "found"; handle: string; profile: XProfilePreview }
  | { kind: "not_found"; handle: string }
  | { kind: "unavailable"; handle: string };

export function formatFollowers(n: number | null): string | null {
  if (n == null || !Number.isFinite(n)) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  return String(n);
}

function Avatar({ profile, size }: { profile: XProfilePreview; size: number }) {
  const [broken, setBroken] = useState(false);
  const initials = (profile.name || profile.screenName || "?").slice(0, 2);
  if (!profile.avatarUrl || broken) {
    return (
      <div
        style={{ width: size, height: size }}
        className="shrink-0 rounded-full bg-gray-200 dark:bg-white/10 flex items-center justify-center text-sm font-semibold uppercase text-gray-500 dark:text-white/60"
      >
        {initials}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={profile.avatarUrl}
      alt={`@${profile.screenName} avatar`}
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full object-cover bg-gray-200 dark:bg-white/10"
    />
  );
}

/** Compact profile line (avatar, name, @handle, verified, followers). */
export function XProfileSummary({ profile, size = 40 }: { profile: XProfilePreview; size?: number }) {
  const followers = formatFollowers(profile.followers);
  return (
    <div className="flex items-center gap-3 min-w-0">
      <Avatar profile={profile} size={size} />
      <div className="min-w-0">
        <div className="flex items-center gap-1 font-semibold truncate">
          <span className="truncate">{profile.name}</span>
          {profile.verified && (
            <BadgeCheck
              className={`h-4 w-4 shrink-0 ${profile.verifiedType === "business" ? "text-amber-500" : profile.verifiedType === "government" ? "text-gray-500" : "text-sky-500"}`}
              aria-label="Verified on X"
            />
          )}
        </div>
        <div className="text-xs text-gray-500 dark:text-white/50 truncate">
          @{profile.screenName}
          {followers && <span> · {followers} followers</span>}
        </div>
      </div>
    </div>
  );
}

/** Live lookup feedback under the @handle input. */
export function XHandleLookupStatus({ state }: { state: XLookupState }) {
  if (state.kind === "idle") return null;
  if (state.kind === "loading") {
    return (
      <div className="flex items-center gap-2 px-1 py-1 text-xs text-gray-500 dark:text-white/50">
        <Spinner size={14} /> Looking up @{state.handle} on X…
      </div>
    );
  }
  if (state.kind === "found") {
    return (
      <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/40 px-3.5 py-2.5">
        <XProfileSummary profile={state.profile} />
      </div>
    );
  }
  if (state.kind === "not_found") {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
        <UserX className="h-4 w-4 shrink-0" />
        <span>No X account found for @{state.handle}. Check the spelling.</span>
      </div>
    );
  }
  return (
    <p className="px-1 text-xs text-gray-500 dark:text-white/50">
      Couldn&apos;t check @{state.handle} on X right now — you can still send.
    </p>
  );
}
