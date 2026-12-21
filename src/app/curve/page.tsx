import { CurveLaunchPage } from "./curve-launch";

// Wallet page (signs with passkey): render per request so the strict CSP nonce applies.
export const dynamic = "force-dynamic";

export default function CurvePage() {
  return <CurveLaunchPage />;
}
