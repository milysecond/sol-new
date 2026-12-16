import { jsonNoStore, vibedEnabled } from "@/lib/vibed-server";

export const dynamic = "force-dynamic";

/** Public: are cards switched on? (Both Vibed secrets set.) No user data. */
export async function GET() {
  return jsonNoStore({ enabled: vibedEnabled() });
}
