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
/**
 * After a quote that ends in a digit, the number goes on (the third check of #545; refusing is the safe direction): one separator from
 * `[.,' ]` at most and a digit ("5 000", "5'000", "0.50", "5,000"); spaces and a scale word, any of its forms ("5 million",
 * "5 millions", "5 Millionen"), or a scale abbreviation standing alone ("5k", "5 mkr", "5 MSEK", "5 Mio."); or a range: a dash or "to",
 * an optional currency sign and a digit ("$5-10", "$5–$10", "5 to 10"). Dashes are already "-" here (`normalizeForMatch`). "5 km",
 * "5 kg", "5 kr", "5 minutes" and "5 members" go on as words, not numbers.
 */
const NUMBER_GOES_ON =
  /^(?:[.,' ]?\p{N}| *(?:(?:thousand|million|milliard|billion|trillion|miljon|miljard|tusen|lakh|crore)\p{L}*|(?:k|m|b|t|bn|tn|mn|mln|mio|mrd|md|mkr|mnkr|tkr|mdkr|msek|tsek)(?![\p{L}\p{N}]))| *(?:-|to) *\p{Sc}?\p{N})/iu
/** Before a quote that starts with a number: a digit, a digit and one separator, or a minus sign that is not a hyphen inside a word. */
const NUMBER_CAME_BEFORE = /(?:\p{N}[.,' ]?|(?<![\p{L}\p{N}])[-−])$/u
/** Before a quote that starts with a number or a currency sign and a digit: the start of a range ("5-10 points", "$5 - $10"). */
const RANGE_CAME_BEFORE = /\p{N} *- *$/u

/**
 * Whether a match of `q` at `at` in `text` cuts a number at its start or its end: the number checks of `boundedIndex`, alone. Both
 * strings are expected with dashes as "-" (as `normalizeForMatch` leaves them); the page souvenir check (`web/souvenir.ts`) uses it too.
 */
export function cutsNumber(text: string, at: number, q: string): { start: boolean; end: boolean } {
  const endsInDigit = DIGIT.test(q.at(-1)!)
  const startsWithNumber = DIGIT.test(q[0]!) || (/[.,]/.test(q[0]!) && DIGIT.test(q[1] ?? ''))
  const startsWithAmount = startsWithNumber || (/\p{Sc}/u.test(q[0]!) && DIGIT.test(q[1] ?? ''))
  const rest = text.slice(at + q.length, at + q.length + 20)
  const head = text.slice(Math.max(0, at - 20), at)
  return {
    start: (startsWithNumber && NUMBER_CAME_BEFORE.test(head)) || (startsWithAmount && RANGE_CAME_BEFORE.test(head)),
    // A number is never cut short: "$0" is not "$0.50", "5" not "5 000 kr", "5k" or "5 million", "1" not "1%".
    end: endsInDigit && (NUMBER_GOES_ON.test(rest) || (!q.includes('%') && /^ *%/.test(rest))),
  }
}

/** Where the quote stands on its own in normalised text, or -1. */
function boundedIndex(text: string, q: string): number {
  for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
    const before = at === 0 ? '' : text[at - 1]!
    const after = at + q.length >= text.length ? '' : text[at + q.length]!
    const cut = cutsNumber(text, at, q)
    const edgeStart = (!WORD_CHAR.test(q[0]!) || !before || !WORD_CHAR.test(before)) && !cut.start
    const edgeEnd = (!WORD_CHAR.test(q.at(-1)!) || !after || !WORD_CHAR.test(after)) && !cut.end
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
