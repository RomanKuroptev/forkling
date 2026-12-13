import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Souvenir } from '@forkling/schema'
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
  /**
   * The page's own words that Merge holds: a quote souvenir's text, a fact souvenir's evidence (never its paraphrase), a search result's
   * cited line. At most 3. Empty for a page only read.
   */
  lines: string[]
  /**
   * Where it came from, for the prompt. `fact` is a proposal's fact that passed its fact check with the second reader's `yes` (field
   * notes only); every other line is only what its site says.
   */
  from: 'souvenir' | 'search' | 'read' | 'fact'
}

/** Days of searches and trips a call is shown. */
const SOURCE_DAYS = 3
/** The most sources a call is shown, so the prompt stays small. Souvenirs come first; search results are at most 40 of them. */
const MAX_SOURCES = 60
const MAX_SEARCH_SOURCES = 40
/** Lines of one source. */
const MAX_LINES = 3
/** The newest souvenir files read from disk. */
const MAX_SOUVENIR_FILES = 200

const DAY_MS = 86_400_000

/** The page words a souvenir holds: a quote's text, a fact's evidence; an image holds none and is left out. */
function souvenirLine(s: Souvenir): string | null {
  if (s.kind === 'quote') return s.content
  if (s.kind === 'fact') return s.evidence
  return null
}

/** The souvenirs on disk, newest first (their files sort by id, which starts with the date). */
function diskSouvenirs(dir: string): Souvenir[] {
  const folder = join(dir, 'souvenirs')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .slice(-MAX_SOUVENIR_FILES)
    .reverse()
    .flatMap((f) => {
      try {
        const s = Souvenir.safeParse(JSON.parse(readFileSync(join(folder, f), 'utf8')))
        return s.success ? [s.data] : []
      } catch {
        return []
      }
    })
}

/** The sources: souvenirs first (newest first), then search results (at most 40), then pages only read; one per address. */
export function questSources(t: Pick<Tick, 'dir' | 'today' | 'tz' | 'nowMs' | 'newSouvenirs' | 'newTrails'>): QuestSource[] {
  const byUrl = new Map<string, QuestSource>()
  let searches = 0
  const add = (url: string, title: string, from: QuestSource['from'], line: string | null) => {
    if (!/^https:\/\//.test(url)) return
    const known = byUrl.get(url)
    if (!known) {
      if (byUrl.size >= MAX_SOURCES) return
      if (from === 'search' && searches >= MAX_SEARCH_SOURCES) return
      if (from === 'search') searches++
    }
    const source = known ?? { url, title, lines: [], from }
    // A search result's line is the search engine's words: it is kept only on an entry that came from search, never added to a
    // souvenir's or a read page's words (the third review of #548).
    if (line && (from !== 'search' || source.from === 'search') && source.lines.length < MAX_LINES && !source.lines.includes(line)) source.lines.push(line)
    if (!source.title && title) source.title = title
    byUrl.set(url, source)
  }
  for (const s of [...t.newSouvenirs].reverse()) if (s.kind !== 'image') add(s.source.url, s.source.title, 'souvenir', souvenirLine(s))
  for (const s of diskSouvenirs(t.dir)) if (s.kind !== 'image') add(s.source.url, s.source.title, 'souvenir', souvenirLine(s))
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
  for (const trail of [...t.newTrails, ...readTrailsSince(t.dir, t.today, SOURCE_DAYS).reverse()]) for (const p of trail.pages) if (!p.failed) add(p.url, p.title, 'read', null)
  return [...byUrl.values()]
}

/** Whether an address is one the call was shown. A fragment and a trailing slash do not make it another page. */
export function knownAddress(sources: readonly QuestSource[], url: string): boolean {
  const key = (u: string) => u.trim().replace(/#.*$/, '').replace(/\/$/, '')
  return sources.some((s) => key(s.url) === key(url))
}
