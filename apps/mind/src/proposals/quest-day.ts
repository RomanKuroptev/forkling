import { dayNumber } from '@forkling/schema'
import { readProjects } from '../builds/projects.ts'
import { clampText } from '../decision.ts'
import type { UserBlock } from '../prompts.ts'
import type { Tick } from '../tick/context.ts'
import { readReviewNotes } from '../world.ts'
import { DAY_MS } from './state.ts'

/**
 * Lane F's lines for the decide and morning calls (lane F's slice 9 hand-in): the day of the quest, the big work, and in the morning
 * the note Merge wrote itself at its last 3-day review. The big-work line is a nudge, measured and logged, never a rail.
 */

const NOTE_WORDS = 150
const NOTE_DAYS = 4

/** "It is day N." and, when a big work is set, what it is for: decide and morning calls only. */
export function questDayBlock(t: Pick<Tick, 'forkling' | 'today' | 'goals' | 'dir' | 'thinkKind'>): UserBlock | null {
  if (t.thinkKind !== 'decide' && t.thinkKind !== 'morning') return null
  const lines: string[] = []
  if (t.forkling.dayOne) lines.push(`It is day ${dayNumber(t.forkling.dayOne, t.today)}.`)
  const id = t.goals.long?.project
  if (id) {
    let name = id
    try {
      name = readProjects(t.dir).projects.find((p) => p.id === id)?.name ?? id
    } catch {
      name = id
    }
    lines.push(`Your big work is ${clampText(name, 60)} (id ${id}). On a day when the rent has no next step, it is the next step.`)
  }
  return lines.length > 0 ? { tag: 'quest-day', lines } : null
}

/** The note of the last 3-day review, in the morning, when it is at most 4 days old (lane F, decided 8.3). Merge's own words. */
export function reviewNoteBlock(t: Pick<Tick, 'dir' | 'nowMs' | 'thinkKind'>): UserBlock | null {
  if (t.thinkKind !== 'morning') return null
  let note
  try {
    note = readReviewNotes(t.dir).at(-1)
  } catch {
    return null
  }
  if (!note || !(t.nowMs - Date.parse(note.at) <= NOTE_DAYS * DAY_MS)) return null
  const words = note.text.trim().split(/\s+/)
  const text = words.slice(0, NOTE_WORDS).join(' ') + (words.length > NOTE_WORDS ? ' …' : '')
  return {
    tag: 'your-last-review',
    source: true,
    heading: `What you noted at your last review (${note.date})`,
    lines: [text],
    note: 'This is your own note to yourself, written hard on purpose.',
  }
}
