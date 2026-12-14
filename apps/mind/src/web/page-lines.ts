import { MAX_PAGE_LINE_CHARS, MAX_PAGE_LINES } from '@forkling/schema'
import { MIN_QUOTE_CHARS, MIN_QUOTE_WORDS } from '../proposals/match.ts'

/**
 * The lines of a read page that its trail keeps under v5, so the map of ways and a proposal have the page's own words to quote (the
 * read call's page text was thrown away before, and a page that left no souvenir reached the scout with no words at all).
 *
 * Every line is the page's text as the read call saw it (cleaned, cut to 3,000 tokens), character for character: a whole line of the
 * page, or whole sentences of a longer one, never reworded and never joined across lines. At most `MAX_PAGE_LINES` (6) lines of at
 * most `MAX_PAGE_LINE_CHARS` (300) characters, a quote's own limit: 1,800 characters of a page at the most, about 450 tokens.
 *
 * Which lines: the page's first lines, because that is where a page says what it is; and before them up to `MAX_AI_LINES` (3) lines
 * from anywhere on the page that speak of AI, because the one quote the map asks of every page is what the place says about AI
 * (decided 4.1.4), and that sentence is seldom at the top. It is a filter on words about AI, never on a way to earn.
 */

/** The lines about AI that are kept ahead of the page's first lines. */
export const MAX_AI_LINES = 3

const ABOUT_AI = [/\bAI\b|\bA\.I\./, /\b(?:artificial intelligence|machine[- ]generated|generative|language models?|llms?|chatbots?|bots?|automated|automation)\b/i]

/** A line a quote could be copied from: a quote is at least 12 characters and 3 words (decided 3.4.2). */
const quotable = (line: string) => line.length >= MIN_QUOTE_CHARS && line.split(/\s+/).filter(Boolean).length >= MIN_QUOTE_WORDS

/** A sentence too long for one line, cut at a word; null when it has no word to cut at (an address, a run of symbols). */
function cutAtWord(text: string): string | null {
  const head = text.slice(0, MAX_PAGE_LINE_CHARS + 1)
  const space = head.lastIndexOf(' ')
  return space >= MAX_PAGE_LINE_CHARS / 2 ? head.slice(0, space).trimEnd() : null
}

/** One line of the page as pieces of at most 300 characters: the line itself, or its sentences packed in order. */
function pieces(line: string): string[] {
  if (line.length <= MAX_PAGE_LINE_CHARS) return [line]
  const out: string[] = []
  let current = ''
  for (const sentence of line.split(/(?<=[.!?])\s+/)) {
    if (current && current.length + 1 + sentence.length <= MAX_PAGE_LINE_CHARS) {
      current += ` ${sentence}`
      continue
    }
    if (current) out.push(current)
    current = ''
    if (sentence.length <= MAX_PAGE_LINE_CHARS) current = sentence
    else {
      const cut = cutAtWord(sentence)
      if (cut) out.push(cut)
    }
  }
  if (current) out.push(current)
  return out
}

/** The lines of a page its trail keeps, in the page's order. `text` is the cleaned page text of the read call. */
export function pageLines(text: string): string[] {
  // " …" at the very end is the mark of the 3,000-token cut, written by code: not the page's words.
  const all = [...new Set(text.replace(/ …$/, '').split('\n').map((l) => l.trim()).filter(Boolean).flatMap(pieces).filter(quotable))]
  const keep = new Set<number>()
  for (let i = 0; i < all.length && keep.size < MAX_AI_LINES; i++) if (ABOUT_AI.some((re) => re.test(all[i]!))) keep.add(i)
  for (let i = 0; i < all.length && keep.size < MAX_PAGE_LINES; i++) keep.add(i)
  return [...keep].sort((a, b) => a - b).map((i) => all[i]!)
}
