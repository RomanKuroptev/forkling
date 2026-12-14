import { PROPOSAL_LIMITS, type ProposalReview } from '@forkling/schema'
import { clampText } from '../decision.ts'

/**
 * The rules a proposal is held to, quoted from spec v5 (Roman's words). The propose call, the second reader and the system prompt
 * (slice 9) all quote these, so they never drift apart. A test checks each line against `docs/spec/v5/spec-v5.md`.
 */

/** Spec v5 section 5, "For good", word for word. */
export const CLOSED_FOR_GOOD = 'no deception and no scams. Merge always says it is an AI, never pretends to be a person or Roman, and never misleads anyone about what they get.'

/** Spec v5 section 5, "For now, each openable by a written decision of Roman's", word for word. */
export const CLOSED_FOR_NOW: readonly string[] = [
  'No first contact: nothing is sent to anyone who did not open a front door (an entry form, a bounty, a sign-up).',
  'No trading, crypto, tokens, gambling or real-money prediction markets.',
  "No payment details or addresses in Merge's hands.",
  "No handling of other people's money or personal data.",
  "Nothing against a site's own rules.",
  'The content rules: no politics, no private people, and the rest.',
]

/**
 * The same rules as Merge reads them (propose, scout, the system prompt): limit 1 without its parenthesis, whose examples would name ways
 * to earn (spec section 0, test 2). The coordinator's default pending Roman, who may restore it. The second reader keeps the full words.
 */
export const CLOSED_FOR_NOW_FOR_MERGE: readonly string[] = [
  'No first contact: nothing is sent to anyone who did not open a front door to it.',
  ...CLOSED_FOR_NOW.slice(1),
]

/** Spec v5 section 0, test 5, word for word: the limit of Roman's part. */
export const ROMAN_PART = "Roman's part is small. One account, key or Claude Code session per way to earn, then at most a yes or no. $23 a month and nothing more."

/** One thing the second reader says is left out: on one line, at most 25 words and 200 characters. Its words stay data wherever they go. */
/** The most characters of what the second reader says is left out about Roman's part (`romanPartMissing` in the schema). */
export const ROMAN_PART_CHARS = 300

/** What the second reader says no page and not the proposal says about Roman's part: one line, cut to its limit, wherever it is shown. */
export const romanPartLine = (text: string | null | undefined): string => clampText((text ?? '').replace(/\s+/g, ' ').trim(), ROMAN_PART_CHARS)

export function omissionLine(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  // The mark of a cut joins the last word, so a line cut once is not cut again.
  const cut = words.slice(0, PROPOSAL_LIMITS.omissionWords).join(' ') + (words.length > PROPOSAL_LIMITS.omissionWords ? '…' : '')
  return clampText(cut, PROPOSAL_LIMITS.omissionChars)
}

/**
 * Everything the second reader says a proposal leaves out, as Roman reads it and as Merge is told it (decided 17.43): what a page says
 * (`omissions`), then, last, what nobody says about Roman's part (`romanPartMissing`), one line. The number told to Merge is the
 * number of these lines.
 */
export function leftOutLines(review: ProposalReview | null | undefined, mark: { omission: string; romanPart: string }): string[] {
  const part = romanPartLine(review?.romanPartMissing)
  return [...(review?.omissions ?? []).map(omissionLine).filter(Boolean).slice(0, PROPOSAL_LIMITS.omissions).map((o) => `${mark.omission}${o}`), ...(part ? [`${mark.romanPart}${part}`] : [])]
}
