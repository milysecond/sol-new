/* eslint-disable @next/next/no-img-element -- SVG masters, not raster images for the optimizer */
/**
 * sol.new brand marks.
 * Pill lockup: light pill on dark grounds, dark pill on light grounds.
 * Clear space is half the pill height. Lockup height never goes under 24px.
 * Compact square spots use the flat tablet (violet on dark, deep on light).
 */

type Ground = "theme" | "dark" | "light";

const PILL_DARK = "/brand/assets/svg/solnew-pill-dark.svg";
const PILL_LIGHT = "/brand/assets/svg/solnew-pill-light.svg";
const TABLET = "/brand/assets/svg/solnew-tablet.svg";
const TABLET_VIOLET = "/brand/assets/svg/solnew-tablet-violet.svg";

export function BrandLockup({
  ground = "theme",
  size = "nav",
  padded = true,
  className = "",
}: {
  /** theme follows the site theme. dark/light forces the ground. */
  ground?: Ground;
  /** nav grows from 24px to 32px at md. min stays 24px. comfortable is 32px. */
  size?: "nav" | "min" | "comfortable";
  /** Half a pill-height of clear space. Turn off when the parent already provides it. */
  padded?: boolean;
  className?: string;
}) {
  const box = !padded
    ? ""
    : size === "comfortable"
      ? "p-4"
      : size === "min"
        ? "p-3"
        : "p-3 md:p-4";
  const img =
    size === "comfortable"
      ? "h-8 w-auto"
      : size === "min"
        ? "h-6 w-auto"
        : "h-6 w-auto md:h-8";
  const frame = `inline-flex shrink-0 items-center ${box} ${className}`;

  if (ground === "dark") {
    return (
      <span className={frame}>
        <img src={PILL_LIGHT} alt="sol.new" className={img} />
      </span>
    );
  }
  if (ground === "light") {
    return (
      <span className={frame}>
        <img src={PILL_DARK} alt="sol.new" className={img} />
      </span>
    );
  }
  return (
    <span className={frame}>
      <img src={PILL_DARK} alt="sol.new" className={`${img} dark:hidden`} />
      <img src={PILL_LIGHT} alt="" className={`${img} hidden dark:block`} />
    </span>
  );
}

export function BrandMark({
  ground = "theme",
  className = "",
  alt = "sol.new",
}: {
  ground?: Ground;
  className?: string;
  alt?: string;
}) {
  if (ground === "dark") {
    return <img src={TABLET_VIOLET} alt={alt} className={className} />;
  }
  if (ground === "light") {
    return <img src={TABLET} alt={alt} className={className} />;
  }
  return (
    <>
      <img src={TABLET} alt={alt} className={`${className} dark:hidden`} />
      <img src={TABLET_VIOLET} alt="" className={`${className} hidden dark:block`} />
    </>
  );
}
