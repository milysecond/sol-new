"use client";

/**
 * Placeholder shown while an address (or the address style list) loads.
 * - "address": one pulsing rounded bar the width of a monospace Solana address.
 * - "chips": pulsing pills matching the /create "Token address" style chips.
 * Pulse stops under prefers-reduced-motion (global rule in globals.css).
 */
export function AddressSkeleton({
  variant = "address",
  chips = 12,
  className = "",
  label = "Loading address",
}: {
  variant?: "address" | "chips";
  chips?: number;
  className?: string;
  label?: string;
}) {
  const pill = "animate-pulse rounded-full bg-black/[0.07] dark:bg-white/[0.10]";
  // Varying widths so the chips look like the real style labels.
  const widths = ["w-16", "w-12", "w-14", "w-12", "w-14", "w-[4.5rem]", "w-16", "w-14", "w-12", "w-14", "w-16", "w-12"];
  return (
    <span
      role="status"
      aria-busy="true"
      aria-live="polite"
      data-testid="address-skeleton"
      className={`${variant === "chips" ? "flex flex-wrap gap-1.5" : "block"} ${className}`}
    >
      <span className="sr-only">{label}</span>
      {variant === "chips" ? (
        Array.from({ length: chips }).map((_, i) => (
          <span
            key={i}
            aria-hidden="true"
            className={`${pill} inline-block h-[30px] border border-transparent ${widths[i % widths.length]}`}
          />
        ))
      ) : (
        <span
          aria-hidden="true"
          className={`${pill} block h-[1em] w-full max-w-[44ch] align-middle`}
        />
      )}
    </span>
  );
}
