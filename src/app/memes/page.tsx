import MemesClient from "./memes-client";

// Render per request so Next.js stamps the CSP nonce on its scripts.
export const dynamic = "force-dynamic";

export default function MemesPage() {
  return <MemesClient />;
}
