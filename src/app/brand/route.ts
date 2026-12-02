import { brandHtml } from "./html";

/**
 * /brand is the static brand guidelines page. A route handler serves the
 * document so the App Router shell, onboard rewrite, and deep-link guard
 * never wrap it. Relative asset URLs resolve under /brand/assets/ via
 * <base href="/brand/">. The same file is also in public/brand/index.html.
 */
export function GET() {
  return new Response(brandHtml, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
