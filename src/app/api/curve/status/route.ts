/** GET /api/curve/status[?owner=<pubkey>] — Curve launch funding status + daily free-launch counter (24 per UTC day, shared with Flat). */
export const dynamic = "force-dynamic";
export { GET } from "../build/route";
