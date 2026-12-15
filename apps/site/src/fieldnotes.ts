import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dayNumber, localDateIn, parseFieldNote, type FieldNote } from '@forkling/schema'
import { win } from './front.ts'
import { esc } from './md.ts'
import { breakable } from './page5.ts'

/**
 * The field notes (spec v5 3.7, decided 4.2 and 10.8): `/fieldnotes/` and `/fieldnotes/<id>/`. A field note is a short page in the
 * forkling's own words about one thing the quest showed it, with its sources. Only a note whose state is `published` is ever shown:
 * one that is being checked or was dropped has no page, no row and no word on the site. A source is shown as what its site says
 * ("<host> says"), never as a fact (decided 16.1). Everything in a note is escaped and shown as text: no markup, no link of its own.
 */

/** The published notes of a world, newest first, and the names of the files that do not read. A file counts only when its name is its id. */
export function loadFieldNotes(world: string): { notes: FieldNote[]; unreadable: string[] } {
  const folder = join(world, 'fieldnotes')
  if (!existsSync(folder)) return { notes: [], unreadable: [] }
  const notes: FieldNote[] = []
  const unreadable: string[] = []
  for (const f of readdirSync(folder).filter((x) => x.endsWith('.md')).sort()) {
    let note: FieldNote | null = null
    try {
      note = parseFieldNote(readFileSync(join(folder, f), 'utf8'))
    } catch {
      note = null
    }
    if (!note || note.id !== f.slice(0, -3)) unreadable.push(f)
    else if (note.state === 'published') notes.push(note)
  }
  notes.sort((a, b) => b.writtenAt.localeCompare(a.writtenAt) || a.id.localeCompare(b.id))
  return { notes, unreadable }
}

// ---- the lines code writes

export const FIELD_NOTES_ABOUT = (name: string): string => `A field note is a short page about one thing ${name} found out while trying to earn its rent, with the pages it rests on. Each one is checked by a second reader before it is shown here.`
export const SOURCES_LINE = 'A quote shows only that its site says it, not that it is true.'
export const unreadableNotesLine = (n: number): string => (n === 1 ? 'One field note file does not read and is not shown.' : `${n} field note files do not read and are not shown.`)

const shortDate = (tz: string, iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(iso))
const hostOf = (url: string) => url.replace(/^https:\/\//, '').replace(/[/?#].*$/, '')
/** A web address as a link with its host and path as the words. Only https addresses reach here (the schema), and it is escaped. */
const source = (url: string) => `<a href="${esc(url)}" rel="noopener noreferrer">${breakable(url.replace(/^https:\/\//, '').replace(/\/$/, ''))}</a>`
const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replaceAll('\n', '<br>')}</p>`)
    .join('')

export interface FieldNotesInput {
  notes: readonly FieldNote[]
  unreadable: readonly string[]
  name: string
  timezone: string
  dayOne: string | undefined
  /** The title of a proposal this build has a page for, or null. */
  proposalTitle: (id: string) => string | null
  /** Whether `/quest/ways/` is written in this build. */
  waysPage: boolean
  add: (rel: string, input: { title: string; active: string; body: string; shell?: 'window' | 'bare'; css?: string }) => void
}

type Clock = Pick<FieldNotesInput, 'timezone' | 'dayOne'>
const when = (i: Clock, iso: string): string => {
  const day = i.dayOne ? Math.max(1, dayNumber(i.dayOne, localDateIn(i.timezone, Date.parse(iso)))) : null
  return `${shortDate(i.timezone, iso)}${day !== null ? `, day ${day}` : ''}`
}

/** Where a note starts from (decided 4.2.3), as words: the map of ways, or a proposal by its title. `root` is the way to the site root. */
function fromWords(n: FieldNote, i: Pick<FieldNotesInput, 'proposalTitle' | 'waysPage'>, root: string): string {
  if (n.from === 'ways') return i.waysPage ? `<a href="${root}quest/ways/">the map of ways to earn</a>` : 'the map of ways to earn'
  const title = i.proposalTitle(n.from)
  return `the proposal “${title !== null ? `<a href="${root}proposals/${esc(n.from)}/">${esc(title)}</a>` : esc(n.from)}”`
}

export function fieldNoteBody(n: FieldNote, i: Omit<FieldNotesInput, 'add' | 'notes' | 'unreadable'>): string {
  const note = win(
    'fieldnote',
    'fieldnote.txt',
    [
      `<p class="quiet">From: ${fromWords(n, i, '../../')}. Written ${esc(when(i, n.writtenAt))}.${n.checkedAt ? ` Checked ${esc(when(i, n.checkedAt))}.` : ''}</p>`,
      `<h3>What I found</h3><p>${esc(n.finding)}</p>`,
      `<div class="q-log">${paragraphs(n.body)}</div>`,
      `<p class="quiet">These are ${esc(i.name)}'s own words.</p>`,
    ].join('\n'),
    'q-note',
  )
  const sources = win(
    'sources',
    'sources',
    [
      `<p class="quiet">${esc(SOURCES_LINE)}</p>`,
      `<ul class="q-facts">${n.sources.map((s) => `<li class="q-fact"><p class="q-quote"><span class="q-says">${esc(hostOf(s.url))} says:</span> “${esc(s.quote)}”&nbsp;${source(s.url)}</p></li>`).join('')}</ul>`,
    ].join('\n'),
    'q-sources',
  )
  return [`<h1 class="headline q-headline">${esc(n.title)}</h1>`, '<div class="q-stack">', note, sources, '<p class="foot"><a href="../">All field notes</a></p>', '</div>'].join('\n')
}

/** Whether this build writes `/fieldnotes/`: only when there is a published note, or a file that does not read. */
export const hasFieldNotes = (f: { notes: readonly FieldNote[]; unreadable: readonly string[] }): boolean => f.notes.length > 0 || f.unreadable.length > 0

/** Writes `/fieldnotes/` and one page per published note. Nothing is written for a world with no note to show. */
export function renderFieldNotes(i: FieldNotesInput): void {
  if (!hasFieldNotes(i)) return
  const rows = i.notes.map((n) => `<li><span class="q-ptitle"><a href="${esc(n.id)}/">${esc(n.title)}</a></span><small class="quiet">${esc(when(i, n.writtenAt))}. ${esc(n.finding)}</small></li>`)
  const page = (rel: string, title: string, body: string) => i.add(rel, { title, active: 'fieldnotes/', shell: 'bare', css: 'v5.css', body })
  page(
    'fieldnotes/index.html',
    'Field notes',
    [
      '<h1 class="headline q-headline">Field notes</h1>',
      '<div class="q-stack">',
      win(
        'fieldnotes',
        'field notes',
        [
          `<p class="quiet">${esc(FIELD_NOTES_ABOUT(i.name))}</p>`,
          rows.length > 0 ? `<ul class="q-props q-all">${rows.join('')}</ul>` : '',
          i.unreadable.length > 0 ? `<p class="quiet">${esc(unreadableNotesLine(i.unreadable.length))}</p>` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        'q-strip',
      ),
      '</div>',
    ].join('\n'),
  )
  for (const n of i.notes) page(`fieldnotes/${n.id}/index.html`, n.title, fieldNoteBody(n, i))
}

/** A day and a month in the world's time zone, for a row on the front page. */
export const noteDay = shortDate
