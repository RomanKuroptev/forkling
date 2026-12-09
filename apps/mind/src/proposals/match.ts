/**
 * The word-for-word match of the fact check (decided 3.4.2), as the prototype did it (`docs/review/sim-week-2026-12-06/factcheck.mjs`):
 * case-insensitive, with Unicode forms, quote marks, dashes, no-break spaces and runs of white space made the same on both sides. A
 * quote's own surrounding quote marks are taken off. The quote is matched against the whole cleaned page, never the 3,000-token cut.
 * A match must stand on its own: the page has no letter or digit right before or after it (so "$5" never matches inside "$500").
 */

/** The shortest quote that counts (decided 3.4.2), and the fewest words (the review of #545). */
export const MIN_QUOTE_CHARS = 12
export const MIN_QUOTE_WORDS = 3

export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** The quote without the quote marks a model often wraps it in. */
export const bareQuote = (quote: string): string => quote.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()

/** The normalised quote, or null when it is too short to count. */
function matchable(quote: string): string | null {
  const q = normalizeForMatch(bareQuote(quote))
  return q.length >= MIN_QUOTE_CHARS && q.split(' ').filter(Boolean).length >= MIN_QUOTE_WORDS ? q : null
}

const WORD_CHAR = /[\p{L}\p{N}]/u
const DIGIT = /\p{N}/u
const SEP = /[.,]/

/** Where the quote stands on its own in normalised text, or -1. */
function boundedIndex(text: string, q: string): number {
  for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
    const before = at === 0 ? '' : text[at - 1]!
    const after = at + q.length >= text.length ? '' : text[at + q.length]!
    const after2 = text[at + q.length + 1] ?? ''
    const before2 = at >= 2 ? text[at - 2]! : ''
    // A number goes on past "." or "," and a digit: "$0" is not "$0.50", nor "$5" "$5,000".
    const edgeStart = (!WORD_CHAR.test(q[0]!) || !before || !WORD_CHAR.test(before)) && !(DIGIT.test(q[0]!) && SEP.test(before) && DIGIT.test(before2))
    const edgeEnd = (!WORD_CHAR.test(q.at(-1)!) || !after || !WORD_CHAR.test(after)) && !(DIGIT.test(q.at(-1)!) && SEP.test(after) && DIGIT.test(after2))
    if (edgeStart && edgeEnd) return at
  }
  return -1
}

/** Whether `quote` is on the page, word for word as decided 3.4.2 says. A quote under 12 characters or 3 words never is. */
export function quoteOnPage(quote: string, page: string): boolean {
  const q = matchable(quote)
  return q !== null && boundedIndex(normalizeForMatch(page), q) >= 0
}

/**
 * About `chars` characters of the page around the quote (decided 3.4.3: ~1,500 tokens around each), or null when it is not there.
 * It is cut from the page as written when that excerpt still holds the quote, and otherwise from the normalised text, so padding
 * that changes length under normalisation can never move the excerpt away from the quote.
 */
export function aroundQuote(quote: string, page: string, chars = 6000): string | null {
  const q = matchable(quote)
  if (!q) return null
  const flat = page.replace(/\s+/g, ' ')
  const norm = normalizeForMatch(flat)
  const at = boundedIndex(norm, q)
  if (at < 0) return null
  const start = Math.max(0, at - Math.floor((chars - q.length) / 2))
  const raw = flat.slice(start, start + chars).trim()
  if (normalizeForMatch(raw).includes(q)) return raw
  return norm.slice(start, start + chars).trim()
}
