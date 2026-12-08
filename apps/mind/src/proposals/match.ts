/**
 * The word-for-word match of the fact check (decided 3.4.2), as the prototype did it (`docs/review/sim-week-2026-12-06/factcheck.mjs`):
 * case-insensitive, with Unicode forms, quote marks, dashes, no-break spaces and runs of white space made the same on both sides. A
 * quote's own surrounding quote marks are taken off. The quote is matched against the whole cleaned page, never the 3,000-token cut.
 */

/** The shortest quote that counts (decided 3.4.2). */
export const MIN_QUOTE_CHARS = 12

export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** The quote without the quote marks a model often wraps it in. */
export const bareQuote = (quote: string): string => quote.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()

/** Whether `quote` is on the page, word for word as decided 3.4.2 says. A quote shorter than 12 characters never is. */
export function quoteOnPage(quote: string, page: string): boolean {
  const q = normalizeForMatch(bareQuote(quote))
  return q.length >= MIN_QUOTE_CHARS && normalizeForMatch(page).includes(q)
}

/** About `chars` characters of the page around the quote (decided 3.4.3: the second reader gets ~1,500 tokens around each), or null when it is not there. */
export function aroundQuote(quote: string, page: string, chars = 6000): string | null {
  const flat = page.replace(/\s+/g, ' ')
  const lower = normalizeForMatch(flat)
  const q = normalizeForMatch(bareQuote(quote))
  if (q.length < MIN_QUOTE_CHARS) return null
  // The normalised text keeps the length of the flattened page closely enough to cut around the match.
  const at = lower.indexOf(q)
  if (at < 0) return null
  const start = Math.max(0, at - Math.floor((chars - q.length) / 2))
  return flat.slice(start, start + chars).trim()
}
