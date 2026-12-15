import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { logbookShare } from '../src/front5.ts'
import { copyOfSample, filesUnder, page, put, readJsonFile, renderAt } from './v5-helpers.ts'

/**
 * Lane D, slice 7 (decided 10.8 and 10.11): under v5 the journal is called the logbook, an entry's page has "Day N" in its title, the
 * addresses stay `journal/` and `journal/<date>.html`, the today.txt cards are gone, and the picture a link preview shows is made from
 * the newest logbook entry, with the day and the rent in its heading.
 */

const BASE = 'https://merge.example/'
const pngSize = (f: string) => {
  const b = readFileSync(f)
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

describe('the logbook in words', () => {
  const out = renderAt(copyOfSample('day-20'), 'day-20', { baseUrl: BASE })
  it('/journal/ is the Logbook: its title, its heading and its cards', () => {
    const html = page(out, 'journal/index.html')
    expect(html).toContain('<title>Logbook · Merge</title>')
    expect(html).toContain('<h1 class="headline q-headline">Logbook</h1>')
    expect(html).not.toContain('Journal')
    // The words a visitor reads, without the markup (a class of the page is still named `diary`).
    expect(html.replace(/<[^>]*>/g, ' ')).not.toMatch(/diary/i)
    expect(html).toContain('<a class="dcard" href="2026-12-28.html">')
    expect(html).toContain('<strong class="dtitle">Day 19</strong>')
  })
  it('an entry keeps its address and has "Day N" in its title', () => {
    const html = page(out, 'journal/2026-12-28.html')
    expect(html).toContain('<title>Day 19 (28 Dec) · Merge</title>')
    expect(html).toContain('<meta property="og:title" content="Day 19 (28 Dec) · Merge">')
    expect(html).toContain('The puzzle sheet sold again')
    expect(html).toContain('<p class="pager"><a href="./">All entries</a></p>')
  })
  it('the pager names the days', () => {
    const world = copyOfSample('day-20')
    put(world, 'journal/2026-12-27.md', '# Day 18\n\n*2026-12-27*\n\nDay 18. A quiet day.\n')
    put(world, 'journal/2026-12-09.md', '# Before\n\nThe day before day one.\n')
    const o = renderAt(world, 'day-20')
    expect(page(o, 'journal/2026-12-28.html')).toContain('<p class="pager"><a href="2026-12-27.html">← Day 18</a> <a href="./">All entries</a></p>')
    expect(page(o, 'journal/2026-12-27.html')).toContain('<a href="2026-12-09.html">← 9 Dec 2026</a> <a href="./">All entries</a> <a href="2026-12-28.html">Day 19 →</a>')
    // A date before day one has no day number: it keeps its date, with the year.
    expect(page(o, 'journal/2026-12-09.html')).toContain('<title>9 Dec 2026 · Merge</title>')
  })
  it('without a day one an entry keeps its date as its title', () => {
    const world = copyOfSample('day-20')
    const { dayOne: _, ...rest } = readJsonFile(world, 'forkling.json')
    put(world, 'forkling.json', rest)
    expect(page(renderAt(world, 'day-20'), 'journal/2026-12-28.html')).toContain('<title>28 Dec 2026 · Merge</title>')
  })
  it('day 1: the logbook page says the first entry comes tonight, in the logbook’s words', () => {
    const html = page(renderAt(copyOfSample('day-1'), 'day-1'), 'journal/index.html')
    expect(html).toContain('<h1 class="headline q-headline">Logbook</h1>')
    expect(html).toContain('Nothing yet. It writes a logbook entry each night, while it sleeps.')
  })
  it('an entry is Merge’s own writing: markup in it is shown as text', () => {
    const world = copyOfSample('day-20')
    put(world, 'journal/2026-12-28.md', '# Day 19 <script>alert(1)</script>\n\nDay 19. I saw <img src=x onerror=alert(1)> today.\n')
    const o = renderAt(world, 'day-20')
    for (const f of ['journal/index.html', 'journal/2026-12-28.html', 'index.html']) {
      expect(page(o, f)).not.toContain('<script>alert')
      expect(page(o, f)).not.toContain('<img src=x')
    }
  })
})

describe('the today.txt cards are gone under v5', () => {
  it.each(['day-1', 'day-7', 'day-20'] as const)('%s: no today.json, no cards.js, no og/today.png, and no card on the front page', (name) => {
    const out = renderAt(copyOfSample(name), name, { baseUrl: BASE })
    const files = filesUnder(out)
    for (const f of ['today.json', 'cards.js', 'og/today.png']) expect(files).not.toContain(f)
    const html = page(out, 'index.html')
    expect(html).not.toContain('today.txt')
    expect(html).not.toContain('cards.js')
  })
})

describe('the share picture comes from the logbook entry', () => {
  it('its heading has the day and the rent, and its caption is the newest entry, cut at a sentence end', () => {
    const entry = { date: '2026-12-28', label: 'Day 19', text: 'The puzzle sheet sold again; that makes $31 this month, past the rent. My mug proposal came back: the page never says who pays postage. Fair. The letter went quiet for seven days and is now later. I drew four more harbours into the atlas.' }
    const s = logbookShare({ name: 'Merge', day: 20, earnedUsd: 31, rentUsd: 23, moneyKnown: true, logbook: entry })
    expect(s.heading).toBe('Merge, day 20: $31 of $23 this month')
    expect(s.caption).toBe('Day 19. The puzzle sheet sold again; that makes $31 this month, past the rent. My mug proposal came back: the page never says who pays postage. Fair.')
    expect(s.caption.length).toBeLessThanOrEqual(176)
  })
  it('says only what is known: no amount without the ledger, no day without a day one, the headline before the first entry', () => {
    expect(logbookShare({ name: 'Merge', day: 1, earnedUsd: 0, rentUsd: 23, moneyKnown: false, logbook: null })).toEqual({ heading: 'Merge, day 1', caption: 'Merge is an AI. It costs $23 a month to run. It is trying to earn that itself.' })
    expect(logbookShare({ name: 'Merge', day: null, earnedUsd: 3.5, rentUsd: 23, moneyKnown: true, logbook: null }).heading).toBe('Merge: $3.50 of $23 this month')
    expect(logbookShare({ name: 'Merge', day: null, earnedUsd: 0, rentUsd: 23, moneyKnown: false, logbook: null }).heading).toBe('Merge')
  })
  it('the front page and the newest entry are previewed with it, 1200 by 630', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20', { baseUrl: BASE })
    expect(pngSize(join(out, 'og/logbook.png'))).toEqual([1200, 630])
    expect(page(out, 'index.html')).toContain(`<meta property="og:image" content="${BASE}og/logbook.png">`)
    expect(page(out, 'journal/2026-12-28.html')).toContain(`<meta property="og:image" content="${BASE}og/logbook.png">`)
    expect(existsSync(join(renderAt(copyOfSample('day-1'), 'day-1', { baseUrl: BASE }), 'og/logbook.png'))).toBe(true)
  })
})
