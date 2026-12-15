import { dayNumber, localDateIn } from '@forkling/schema'
import { win } from './front.ts'
import { esc } from './md.ts'

/**
 * The one page frame of a v5 world (the look review of 15 December 2026: a v5 site had two page styles). The quest, proposal and field
 * note pages draw it themselves: the heading above, and windows with lowercase file-name titles under it, on a desktop whose icons
 * stand where they do on the front page. Every other page of a v5 world (the logbook, the workshop, a project, past lives, the notes)
 * was written for the v4 window in the middle of the screen; `framed5` puts such a page into the same frame, with nothing of its words
 * changed. Only for a world with `v5.on`: a v4 world keeps its window, byte for byte.
 */

/** The window's title for a page, by the section it belongs to (its `active` path): a short lowercase file name that fits a phone. */
const FILES: Record<string, string> = {
  'journal/': 'logbook.txt',
  'workshop/': 'workshop.exe',
  'projects/': 'project.exe',
  'gallery/': 'gallery.exe',
  'notes/': 'notes.exe',
  'about/': 'whoami.txt',
  'page/': 'page.txt',
  'past/': 'past.sav',
  'v1/': 'past.sav',
  'v2/': 'past.sav',
  'archive/': 'past.sav',
  'under-the-hood/': 'hood.exe',
  'notebook/': 'notebook.txt',
  'obsessions/': 'obsessions.txt',
  'why/': 'why.txt',
  'places/': 'places.exe',
  'requests/': 'requests.txt',
  'trails/': 'trails.txt',
}
export const fileOf = (active: string): string => FILES[active] ?? 'page.txt'

/**
 * A page written for the v4 window, in the v5 frame. Its own first plain heading becomes the heading above the window (it is already
 * HTML, escaped where it was made); a page with none gets `title`, escaped here.
 */
export function framed5(o: { title: string; active: string; body: string }): string {
  const m = /<h1>([\s\S]*?)<\/h1>\n?/.exec(o.body)
  const heading = m ? m[1]! : esc(o.title)
  const body = m ? o.body.slice(0, m.index) + o.body.slice(m.index + m[0].length) : o.body
  return [`<h1 class="headline q-headline">${heading}</h1>`, '<div class="q-stack">', win('page5', fileOf(o.active), body, 'q-page'), '</div>'].join('\n')
}

/**
 * A web address as the words of a link that follows a quote: escaped, with a place to break before each dot and slash. So the link
 * starts on the quote's own line and breaks between its parts ("jam.example.org" and "/rules"), never in the middle of a word and
 * never by dropping whole to a line of its own.
 */
export const breakable = (text: string): string => text.split(/(?=[./])/).map(esc).join('<wbr>')

// ---- the short date of a v5 page: "13 Dec, day 4"

const dayMonth = (tz: string, at: Date, year = false) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(at)

export interface Clock5 {
  timezone: string
  dayOne: string | undefined
}

/** A moment as "13 Dec, day 4": the day counted from the world's day one, as the rent window counts. Before day one, or with none, "13 Dec 2026". */
export function when5(c: Clock5, iso: string): string {
  const day = c.dayOne ? dayNumber(c.dayOne, localDateIn(c.timezone, Date.parse(iso))) : 0
  return day >= 1 ? `${dayMonth(c.timezone, new Date(iso))}, day ${day}` : dayMonth(c.timezone, new Date(iso), true)
}

/** A calendar date (`2026-12-13`) the same way. `day: false` leaves the day number out, where the words beside it already say it. */
export function date5(c: Pick<Clock5, 'dayOne'>, date: string, o: { day?: boolean } = {}): string {
  const at = new Date(`${date}T12:00:00Z`)
  const day = c.dayOne ? dayNumber(c.dayOne, date) : 0
  if (day < 1) return dayMonth('UTC', at, true)
  return o.day === false ? dayMonth('UTC', at) : `${dayMonth('UTC', at)}, day ${day}`
}
