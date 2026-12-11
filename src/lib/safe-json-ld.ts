/**
 * Security audit H-1: serialize data for an inline <script type="application/ld+json">.
 *
 * Plain JSON.stringify leaves "<", ">" and "&" intact, so a value containing
 * "</script><script>..." closes the tag and runs attacker script. Escaping them
 * as \uXXXX keeps the output valid JSON (it parses back to identical data) while
 * making it impossible to break out of the script element. U+2028/U+2029 are
 * escaped too (legal in JSON, but line terminators in older JS parsers).
 */
export function safeJsonLd(data: unknown): string {
  return (JSON.stringify(data) ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
