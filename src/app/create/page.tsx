import { resolveCreateLaunchChoice } from "@/lib/create-launch-choice";
import { FlatCreatePage } from "./flat-create";
import { CurveLaunchPage } from "../curve/curve-launch";
import { FairLaunchPage } from "../fair/fair-launch";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

/**
 * /create is Curve-first. Flat and Fair are secondary flows reachable via
 * ?type=flat / ?type=fair (or ?mode=...).
 */
export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const choice = resolveCreateLaunchChoice(await searchParams);
  if (choice === "flat") return <FlatCreatePage />;
  if (choice === "fair") return <FairLaunchPage />;
  return <CurveLaunchPage />;
}
