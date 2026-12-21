/**
 * Which launch flow /create shows.
 *
 * Curve is the default, front-and-center launch on /create. Flat and Fair stay
 * reachable in one tap through deep links:
 *   /create               → curve
 *   /create?type=flat     → flat   (also ?mode=flat)
 *   /create?type=fair     → fair   (also ?mode=fair)
 *   /create?type=curve    → curve  (also ?mode=curve)
 * /curve and /fair keep serving their own flows unchanged.
 * Pure helper — safe to unit test without a browser.
 */
export const CREATE_LAUNCH_CHOICES = ["curve", "flat", "fair"] as const;
export type CreateLaunchChoice = (typeof CREATE_LAUNCH_CHOICES)[number];

export const DEFAULT_CREATE_LAUNCH_CHOICE: CreateLaunchChoice = "curve";

type ParamValue = string | string[] | null | undefined;
export type CreateLaunchParams =
  | URLSearchParams
  | { type?: ParamValue; mode?: ParamValue }
  | null
  | undefined;

function first(v: ParamValue): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" ? s.trim().toLowerCase() : null;
}

function asChoice(v: string | null): CreateLaunchChoice | null {
  if (!v) return null;
  if (v === "flat" || v === "spl") return "flat";
  if (v === "fair") return "fair";
  if (v === "curve") return "curve";
  return null;
}

/** Resolve the launch flow for /create from its query params (Curve by default). */
export function resolveCreateLaunchChoice(params: CreateLaunchParams): CreateLaunchChoice {
  if (!params) return DEFAULT_CREATE_LAUNCH_CHOICE;
  const get = (k: "type" | "mode"): ParamValue =>
    params instanceof URLSearchParams ? params.get(k) : params[k];
  // ?type wins over ?mode when both are present and valid.
  return asChoice(first(get("type"))) ?? asChoice(first(get("mode"))) ?? DEFAULT_CREATE_LAUNCH_CHOICE;
}

/** Canonical /create URL for a launch flow. */
export function createLaunchHref(choice: CreateLaunchChoice): string {
  return choice === "curve" ? "/create" : "/create?type=" + choice;
}
