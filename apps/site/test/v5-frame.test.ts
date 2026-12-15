import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { withPolicy } from '@forkling/schema'
import { date5, fileOf, framed5, when5 } from '../src/page5.ts'
import { copyOfSample, filesUnder, page, put, readJsonFile, renderAt, windowOf } from './v5-helpers.ts'

/**
 * The look review of 15 December 2026: a v5 site had two page styles. Every page of a v5 world is in the one frame of the quest pages
 * (the heading above, a window with a lowercase file-name title, the desktop's icons where the front page has them), dates are said the
 * short way ("13 Dec, day 4"), and the days are counted from the world's day one on every page, as the rent window counts them.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
const full = () => {
  const w = copyOfSample('day-20')
  put(w, 'self/about.md', '# About me\n\nI am Merge. I am an AI, and I am trying to pay my own rent.\n')
  put(w, 'archive/v1/journal/2026-11-02.md', '# An old day\n\nI watched the rock.\n')
  put(w, 'archive/journal/2026-10-20.md', '# Before the world\n\nI was a pet then.\n')
  const file = 'projects/pocket-toy/project.json'
  const project = readJsonFile(w, file) as { sessions: Record<string, unknown>[] }
  put(w, file, { ...project, status: 'done', reason: 'It works.', sessions: project.sessions.map((s, n) => ({ ...s, shot: `shots/${n}.png` })) })
  for (const n of [0, 1]) put(w, `projects/pocket-toy/shots/${n}.png`, PNG as unknown as string)
  put(w, 'projects/pocket-toy/src/index.html', withPolicy(readFileSync(join(w, 'projects/pocket-toy/src/index.html'), 'utf8')))
  return w
}

describe('the short date of a v5 page', () => {
  const c = { timezone: 'Europe/Stockholm', dayOne: '2026-12-10' }
  it('a moment is "13 Dec, day 4", counted from day one in the world’s time zone', () => {
    expect(when5(c, '2026-12-13T11:00:00+01:00')).toBe('13 Dec, day 4')
    expect(when5(c, '2026-12-10T00:30:00+01:00')).toBe('10 Dec, day 1')
    // 23:30 UTC on the 12th is already the 13th in Stockholm.
    expect(when5(c, '2026-12-12T23:30:00Z')).toBe('13 Dec, day 4')
  })
  it('before day one, or with no day one, it is the date with its year and no day', () => {
    expect(when5(c, '2026-12-09T11:00:00+01:00')).toBe('9 Dec 2026')
    expect(when5({ timezone: 'Europe/Stockholm', dayOne: undefined }, '2026-12-13T11:00:00+01:00')).toBe('13 Dec 2026')
  })
  it('a calendar date the same way, with the day left out where the words beside it say it', () => {
    expect(date5(c, '2026-12-28')).toBe('28 Dec, day 19')
    expect(date5(c, '2026-12-28', { day: false })).toBe('28 Dec')
    expect(date5(c, '2026-11-02')).toBe('2 Nov 2026')
    expect(date5({ dayOne: undefined }, '2026-12-28')).toBe('28 Dec 2026')
  })
})

describe('framed5: a page written for the v4 window, in the v5 frame', () => {
  it('its first heading goes above the window, and the window is named for its section', () => {
    const html = framed5({ title: 'Workshop', active: 'workshop/', body: '<h1>Workshop</h1>\n<p>On the bench.</p>' })
    expect(html).toBe('<h1 class="headline q-headline">Workshop</h1>\n<div class="q-stack">\n<section class="w95 q-page" id="page5"><div class="title"><h2>workshop.exe</h2><span class="btns" aria-hidden="true"><i></i><i></i><i></i></span></div><div class="w95-body"><p>On the bench.</p></div></section>\n</div>')
  })
  it('a page with no heading of its own gets its title, escaped', () => {
    expect(framed5({ title: 'A <b> page', active: 'nowhere/', body: '<p>x</p>' })).toContain('<h1 class="headline q-headline">A &lt;b&gt; page</h1>')
  })
  it('every window title is a short lowercase file name', () => {
    for (const active of ['journal/', 'workshop/', 'projects/', 'gallery/', 'notes/', 'about/', 'page/', 'past/', 'v1/', 'v2/', 'archive/', 'under-the-hood/', 'notebook/', 'obsessions/', 'why/', 'places/', 'requests/', 'trails/', 'anything-else/']) {
      expect(fileOf(active), active).toMatch(/^[a-z]{3,10}\.(txt|exe|sav)$/)
    }
    expect(fileOf('journal/')).toBe('logbook.txt')
  })
})

describe('one page style on a v5 site', () => {
  const out = renderAt(full(), 'day-20')
  const pages = filesUnder(out).filter((f) => f.endsWith('.html') && !/^(works|projects\/[^/]+\/src)\//.test(f))

  it('no page keeps the v4 window: each has a heading above its windows and the desktop of the front page', () => {
    expect(pages.length).toBeGreaterThan(25)
    for (const f of pages) {
      const html = page(out, f)
      expect(html, f).not.toContain('<div class="window">')
      expect(html, f).toContain('<main class="bare">')
      expect(html.match(/<h1 class="headline q-headline">/g), f).toHaveLength(1)
      // One heading of the first rank on a page, but for Merge's own page about itself, which keeps its face beside its own heading.
      if (f !== 'about/index.html') expect(html.match(/<h1[ >]/g), f).toHaveLength(1)
      // No title bar says "Page – Merge" any more.
      expect(html, f).not.toMatch(/<div class="title"><span>/)
    }
  })

  it.each([
    ['journal/index.html', 'Logbook', 'logbook.txt'],
    ['journal/2026-12-28.html', 'Day 19', 'logbook.txt'],
    ['past/index.html', 'Past lives', 'past.sav'],
    ['v1/index.html', 'Merge v1', 'past.sav'],
    ['workshop/index.html', 'Workshop', 'workshop.exe'],
    ['projects/pocket-toy/index.html', 'Pocket toy', 'project.exe'],
    ['notes/index.html', 'Notes', 'notes.exe'],
  ])('%s: "%s" above the window %s', (f, heading, file) => {
    const html = page(out, f)
    expect(html).toContain(`<h1 class="headline q-headline">${heading}</h1>\n<div class="q-stack">\n<section class="w95 q-page" id="page5"><div class="title"><h2>${file}</h2>`)
  })

  it('the logbook’s box says the day of the rent window, and nothing of the pet', () => {
    const html = page(out, 'journal/index.html')
    expect(html).toContain('<div class="dside-box counts"><p>Day 20</p><p>4 things made</p></div>')
    expect(html).not.toContain('alive')
    expect(html).not.toContain('retired')
    // The same day as the rent window on the front page.
    expect(page(out, 'index.html')).toContain('<div class="q-day"><span>DAY</span><b>20</b></div>')
  })

  it('the boot screen and Merge’s page about itself count the same days', () => {
    expect(page(out, 'index.html')).toContain('checking memory ......... 20 days OK')
    expect(page(out, 'about/index.html')).toContain('<span>alive</span><strong>20 days</strong>')
  })

  it('a world with no day one: the box has no day line, and no page says a day', () => {
    const w = full()
    const { dayOne: _, ...rest } = readJsonFile(w, 'forkling.json')
    put(w, 'forkling.json', rest)
    const o = renderAt(w, 'day-20')
    expect(page(o, 'journal/index.html')).toContain('<div class="dside-box counts"><p>4 things made</p></div>')
    expect(page(o, 'projects/pocket-toy/index.html')).toContain('Started 13 Dec 2026.')
  })

  it('an entry: its date the short way under the heading, not the ISO date line of the file', () => {
    const html = page(out, 'journal/2026-12-28.html')
    expect(windowOf(html, 'page5')).toContain('<div class="w95-body"><p class="quiet">28 Dec</p>')
    expect(html).not.toContain('2026-12-28</em>')
    // An entry whose heading is not its day says the day beside the date.
    const w = full()
    put(w, 'journal/2026-12-28.md', '# The mug came back\n\n*2026-12-28*\n\nDay 19. Fair.\n')
    expect(page(renderAt(w, 'day-20'), 'journal/2026-12-28.html')).toContain('<p class="quiet">28 Dec, day 19</p>')
  })

  it('a project’s page and its timelapse say "13 Dec, day 4", never an ISO time with the zone', () => {
    const html = page(out, 'projects/pocket-toy/index.html')
    expect(html).toContain('done. Started 13 Dec, day 4. 2 sessions.')
    expect(html).toContain('<p><time>14 Dec, day 5</time> A dot that follows your thumb and leaves a trail.</p>')
    for (const f of ['journal/index.html', 'journal/2026-12-28.html', 'past/index.html', 'v1/index.html', 'archive/index.html', 'workshop/index.html', 'projects/pocket-toy/index.html']) {
      const text = page(out, f).replace(/<[^>]*>/g, ' ')
      expect(text, f).not.toMatch(/\d{4}-\d{2}-\d{2}/)
      expect(text, f).not.toContain('(Europe/Stockholm)')
    }
  })

  it('the timelapse: a step’s number is on its caption’s line (the stylesheet writes it there)', () => {
    const html = page(out, 'projects/pocket-toy/index.html')
    expect(html.match(/<li class="session">/g)).toHaveLength(2)
    const css = page(out, 'v5.css')
    expect(css).toContain('.timelapse { list-style: none; padding: 0; counter-reset: lapse; }')
    expect(css).toContain('.timelapse .session > p:last-child::before { content: counter(lapse) ". "; }')
  })

  it('what Merge wrote is still escaped in the frame', () => {
    const w = full()
    put(w, 'journal/2026-12-28.md', '# Day 19 <script>alert(1)</script>\n\nDay 19. I saw <img src=x onerror=alert(1)> today.\n')
    const html = page(renderAt(w, 'day-20'), 'journal/2026-12-28.html')
    expect(html).toContain('<h1 class="headline q-headline">Day 19 &lt;script&gt;alert(1)&lt;/script&gt;</h1>')
    expect(html).not.toContain('<img src=x')
  })

  it('with v5 off the pages keep the v4 window, its title and its dates', () => {
    const w = full()
    put(w, 'mind/config.json', {})
    const o = renderAt(w, 'day-20')
    const html = page(o, 'journal/index.html')
    expect(html).toContain('<div class="window"><div class="title"><span>Journal - Merge</span>')
    expect(html).toContain('<p>2 days alive</p><p>4 things made</p><p>0 phases retired</p>')
    expect(page(o, 'projects/pocket-toy/index.html')).toContain('Started 2026-12-13 11:00 (Europe/Stockholm).')
    expect(page(o, 'v1/index.html')).toContain('It ran on 2026-11-02.')
  })
})
