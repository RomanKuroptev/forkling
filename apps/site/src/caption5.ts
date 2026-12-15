import { cutAtSentence } from '@forkling/sim'
import { esc } from './md.ts'

/** How long a caption on a tile may be before it is cut: about four lines of a tile on a phone. (A session's caption is up to 140 characters, a work's up to 200.) */
export const CAPTION_CHARS = 100

/**
 * A caption on a v5 page (decided 10.12; the phone repairs of the 25 November review): shown whole when it fits; else cut at the last
 * sentence end that fits, never in the middle of a sentence; else, when no sentence ends in time, shown whole in a box that opens on a
 * tap, with its first words as the label. The words are the forkling's own, so they are escaped.
 */
export function caption5(text: string, max = CAPTION_CHARS): string {
  const whole = text.replace(/\s+/g, ' ').trim()
  const cut = cutAtSentence(whole, max)
  if (!cut.endsWith('…') || cut === whole) return `<span class="q-cap">${esc(cut)}</span>`
  return `<details class="q-cap"><summary>${esc(cut)}</summary>${esc(whole)}</details>`
}
