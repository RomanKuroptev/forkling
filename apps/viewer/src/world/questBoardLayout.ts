import { RENT_USD, dayNumber, localDateIn, type QuestSummary } from '@forkling/schema'
import { frontHeight } from './building.ts'

/**
 * The quest board's words and size, as plain data (spec v5 8.2, decided 11.2). The board is a tall window beside the Workshop: the
 * day, the rent number and up to two "trying" lines, all from `questSummary` (the one source of the numbers). With no quest data it
 * says NO SIGNAL under the day, then a small plain line or two, and invents no number.
 */
export const BOARD_W = 2.4

/** The board stands at least as tall as the Workshop's front (`frontHeight` of the building's body), and never shorter than 4 m. */
export const boardHeightFor = (bodyHeight: number): number => Math.max(4, frontHeight(bodyHeight))

/** Dollars as the board shows them: whole when whole, else cents. */
export const QUEST_BOARD_FIGURE = (usd: number): string => (Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`)

export interface BoardLine {
  text: string
  role: 'day' | 'money' | 'trying' | 'signal' | 'note'
}

/** Under NO SIGNAL: what the visitor can still do, with no number in it (the numbers are not known). */
export const NO_SIGNAL_NOTES = ['The numbers show once the board can reach Merge.', 'Tap to open the quest page.'] as const

/**
 * The biggest font size, at most `maxPx` and never below `minPx`, at which a line is no wider than `room` pixels. `widthAt` measures the
 * line at a size. NO SIGNAL is drawn on one line this way: wrapped, its two words fell on top of each other and out of their bar (#614).
 */
export function fitPx(widthAt: (px: number) => number, maxPx: number, room: number, minPx = 12): number {
  let px = Math.floor(maxPx)
  while (px > minPx && widthAt(px) > room) px--
  return Math.max(minPx, px)
}

/** Day N from `forkling.dayOne`, in the world's time zone, at `nowMs`. */
export const dayFor = (dayOne: string, timezone: string, nowMs: number): number => Math.max(1, dayNumber(dayOne, localDateIn(timezone, nowMs)))

/** What the board says. `day` is the day number when `quest` has none (or is missing). */
export function boardLines(quest: QuestSummary | null, day: number): BoardLine[] {
  if (!quest) return [{ text: `DAY ${day}`, role: 'day' }, { text: 'NO SIGNAL', role: 'signal' }, ...NO_SIGNAL_NOTES.map((text): BoardLine => ({ text, role: 'note' }))]
  const lines: BoardLine[] = [{ text: `DAY ${quest.day ?? day}`, role: 'day' }]
  lines.push({ text: `${QUEST_BOARD_FIGURE(quest.earnedUsd)} of $${RENT_USD} earned this month`, role: 'money' })
  lines.push({ text: quest.ownUsd > 0 ? `+${QUEST_BOARD_FIGURE(quest.ownUsd)} of its own` : `Roman pays the rest: ${QUEST_BOARD_FIGURE(quest.rentUsd)}`, role: 'money' })
  if (quest.trials.length > 0) for (const t of quest.trials.slice(0, 2)) lines.push({ text: `trying: ${t.title}`, role: 'trying' })
  else lines.push({ text: `now: ${quest.trying}`, role: 'trying' })
  return lines
}

/** The quest page's address: `quest/` in the site root. The viewer runs at `<site>/world/`, or at the root of a world's own address. */
export function questHref(pageHref: string): string {
  const url = new URL(pageHref.split(/[?#]/)[0]!)
  const dir = url.pathname.replace(/[^/]*$/, '').replace(/world\/$/, '')
  return new URL(`${dir}quest/`, url.origin).href
}
