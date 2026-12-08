import { localDate } from '@forkling/sim'
import type { Tick } from '../tick/context.ts'
import { readSearchDay } from '../world.ts'
import { readTrailsSince } from '../web/wander-state.ts'

/**
 * What a propose or scout call may cite (decided 3.3.3): the pages behind Merge's souvenirs, the search results it was shown, and the
 * pages it read on its trips lately. The call gets these as data and may give only these addresses; code holds it to that.
 */
export interface QuestSource {
  url: string
  title: string
  /** What Merge has of the page in words: a souvenir's quote, a search result's cited line. Empty for a page only read. */
  lines: string[]
  /** Where it came from, for the prompt. */
  from: 'souvenir' | 'search' | 'read'
}

/** Days of searches and trips a call is shown. */
const SOURCE_DAYS = 3
/** The most sources a call is shown, newest first, so the prompt stays small. */
const MAX_SOURCES = 60

const DAY_MS = 86_400_000

/** The sources, newest first, one per address (its lines joined). */
export function questSources(t: Pick<Tick, 'dir' | 'today' | 'tz' | 'nowMs' | 'wander' | 'newSouvenirs' | 'newTrails'>): QuestSource[] {
  const byUrl = new Map<string, QuestSource>()
  const add = (url: string, title: string, from: QuestSource['from'], line: string | null) => {
    if (!/^https:\/\//.test(url)) return
    const known = byUrl.get(url) ?? { url, title, lines: [], from }
    if (line && !known.lines.includes(line)) known.lines.push(line)
    if (!known.title && title) known.title = title
    byUrl.set(url, known)
  }
  for (let d = 0; d < SOURCE_DAYS; d++) {
    const date = localDate(t.tz, t.nowMs - d * DAY_MS)
    let day = null
    try {
      day = readSearchDay(t.dir, date)
    } catch {
      day = null
    }
    for (const search of [...(day?.searches ?? [])].reverse()) for (const r of search.results) add(r.url, r.title, 'search', r.cited)
  }
  for (const s of [...t.newSouvenirs].reverse()) if (s.kind !== 'image') add(s.source.url, s.source.title, 'souvenir', s.kind === 'fact' ? s.evidence : s.content)
  for (const s of [...t.wander.souvenirs].reverse()) add(s.url, '', 'souvenir', s.content)
  for (const trail of [...t.newTrails, ...readTrailsSince(t.dir, t.today, SOURCE_DAYS).reverse()]) for (const p of trail.pages) if (!p.failed) add(p.url, p.title, 'read', null)
  return [...byUrl.values()].slice(0, MAX_SOURCES)
}

/** Whether an address is one the call was shown. Tracking parameters and a trailing slash do not make it another page. */
export function knownAddress(sources: readonly QuestSource[], url: string): boolean {
  const key = (u: string) => u.trim().replace(/#.*$/, '').replace(/\/$/, '')
  return sources.some((s) => key(s.url) === key(url))
}
