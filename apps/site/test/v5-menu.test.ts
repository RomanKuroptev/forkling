import { cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { moreLine } from '../src/front5.ts'
import { menu5, MENU5_KEYS } from '../src/menu5.ts'
import { renderSite } from '../src/render.ts'
import { copyOfSample, filesUnder, page, put, renderAt } from './v5-helpers.ts'

/**
 * The v5 menu (decided 10.7; the mockups of 14 December 2026): World, Quest, Logbook, Proposals, Workshop, Notes, Who am I, Past lives,
 * as the column of icons and as the start menu. An entry is drawn only when its page is written. A v4 world keeps the v4 menu.
 */

const labels = (html: string, nav: 'icons' | 'menu') => {
  const from = html.indexOf(nav === 'icons' ? '<nav class="icons' : '<nav class="menu')
  return [...html.slice(from, html.indexOf('</nav>', from)).matchAll(/<span>([^<]+)<\/span><\/a>/g)].map((m) => m[1])
}
const V4_LABELS = ['Home', 'Journal', 'Notebook', 'Obsessions', 'Why?', 'Under the hood']

describe('the v5 menu', () => {
  it('the eight, in the order of the mockup, each only when its page exists', () => {
    const all = menu5({ quest: true, proposals: true, about: true, page: true, past: true })
    expect(all.map((e) => e.label)).toEqual(['World', 'Quest', 'Logbook', 'Proposals', 'Workshop', 'Notes', 'Who am I', 'Past lives'])
    expect(all.map((e) => e.path)).toEqual(['index.html', 'quest/', 'journal/', 'proposals/', 'workshop/', 'notes/', 'about/', 'past/'])
    expect(all.map((e) => e.key)).toEqual(MENU5_KEYS)
    const few = menu5({ quest: true, proposals: false, about: false, page: false, past: false })
    expect(few.map((e) => e.label)).toEqual(['World', 'Quest', 'Logbook', 'Workshop', 'Notes'])
    expect(menu5({ quest: true, proposals: false, about: false, page: true, past: true }).map((e) => e.path)).toEqual(['index.html', 'quest/', 'journal/', 'workshop/', 'notes/', 'page/', 'past/'])
  })

  it('day 20: six entries on every page (no about page and no past life in the sample), none of the v4 ones', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const pages = filesUnder(out).filter((f) => f.endsWith('.html') && !/^(works|projects\/[^/]+\/src)\//.test(f))
    expect(pages.length).toBeGreaterThan(20)
    for (const f of pages) {
      const html = page(out, f)
      expect(labels(html, 'icons'), f).toEqual(['World', 'Quest', 'Logbook', 'Proposals', 'Workshop', 'Notes'])
      expect(labels(html, 'menu'), f).toEqual(['World', 'Quest', 'Logbook', 'Proposals', 'Workshop', 'Notes'])
      expect(html, f).toContain('<nav class="icons m5" aria-label="Desktop">')
      expect(html, f).toContain('<strong class="m5-bar">Merge 95</strong>')
      for (const old of V4_LABELS) expect(html.includes(`<span>${old}</span></a>`), `${f}: ${old}`).toBe(false)
      expect(html, f).not.toContain('class="icon-img')
      expect(html, f).toMatch(/<link rel="stylesheet" href="(\.\.\/)*v5\.css">/)
    }
  })

  it('day 1: no Proposals entry before the first proposal', () => {
    const html = page(renderAt(copyOfSample('day-1'), 'day-1'), 'index.html')
    expect(labels(html, 'menu')).toEqual(['World', 'Quest', 'Logbook', 'Workshop', 'Notes'])
  })

  it('Who am I and Past lives come with their pages', () => {
    const world = copyOfSample('day-20')
    put(world, 'self/about.md', '# About me\n\nI am Merge.\n')
    put(world, 'archive/v1/journal/2026-11-02.md', '# An old day\n\nI watched the rock.\n')
    const out = renderAt(world, 'day-20')
    const html = page(out, 'quest/index.html')
    expect(labels(html, 'menu')).toEqual(['World', 'Quest', 'Logbook', 'Proposals', 'Workshop', 'Notes', 'Who am I', 'Past lives'])
    expect(html).toContain('<a href="../about/"><span class="m5-ic m5-me" aria-hidden="true"></span><span>Who am I</span></a>')
    expect(html).toContain('<a href="../past/"><span class="m5-ic m5-past" aria-hidden="true"></span><span>Past lives</span></a>')
    expect(filesUnder(out)).toContain('past/index.html')
    expect(filesUnder(out)).toContain('about/index.html')
    expect(filesUnder(out)).toContain('v1/index.html')
  })

  it('the page a visitor is on is marked, and named in the taskbar', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const cases: [string, string][] = [
      ['index.html', 'World'],
      ['quest/index.html', 'Quest'],
      ['quest/ledger/index.html', 'Quest'],
      ['journal/index.html', 'Logbook'],
      ['journal/2026-12-28.html', 'Logbook'],
      ['proposals/tiny-prints/index.html', 'Proposals'],
      ['workshop/index.html', 'Workshop'],
      ['projects/index.html', 'Workshop'],
      ['notes/index.html', 'Notes'],
    ]
    for (const [f, label] of cases) {
      const html = page(out, f)
      expect(html.match(/aria-current="page"/g), f).toHaveLength(2)
      expect(html, f).toMatch(new RegExp(`aria-current="page"><span class="m5-ic m5-[a-z]+" aria-hidden="true"></span><span>${label}</span>`))
      expect(html, f).toContain(`<span class="m5-page">${label}</span>`)
    }
    // A page that is under none of the eight is named by its own title.
    const why = page(out, 'why/index.html')
    expect(why).not.toContain('aria-current')
    expect(why).toContain('<span class="m5-page">Why?</span>')
  })

  it('the taskbar names the section, never one page’s own title (the look review of 15 December 2026)', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const cases: [string, string][] = [
      ['fieldnotes/index.html', 'Field notes'],
      ['fieldnotes/jams-say-yes/index.html', 'Field notes'],
      ['proposals/pocket-jam-entry/index.html', 'Proposals'],
      ['projects/pocket-toy/index.html', 'Workshop'],
      ['places/index.html', 'Places'],
      ['places/home/index.html', 'Places'],
      ['under-the-hood/index.html', 'Under the hood'],
      ['notebook/index.html', 'Notebook'],
    ]
    for (const [f, label] of cases) expect(page(out, f), f).toContain(`<span class="m5-page">${label}</span>`)
    // Every page of the site: what the taskbar says is one of the sections, and no longer than the longest of them.
    const sections = new Set(['World', 'Quest', 'Logbook', 'Proposals', 'Workshop', 'Notes', 'Who am I', 'Past lives', 'Field notes', 'Notebook', 'Obsessions', 'Why?', 'Under the hood', 'Places', 'Requests', 'Trails'])
    for (const f of filesUnder(out).filter((x) => x.endsWith('.html') && !/^(works|projects\/[^/]+\/src)\//.test(x))) {
      const shown = /<span class="m5-page">([^<]*)<\/span>/.exec(page(out, f))?.[1]
      expect(sections.has(shown ?? ''), `${f}: ${shown}`).toBe(true)
    }
  })

  it('the clock is in a box of its own, in Stockholm time, without the name before it', () => {
    const html = page(renderAt(copyOfSample('day-20'), 'day-20'), 'index.html')
    expect(html).toContain('<span class="tray"><time class="clock" data-tz="Europe/Stockholm">14:00</time> Stockholm</span></footer>')
  })

  it('the icons are files of the site, and the stylesheet names them', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    for (const key of MENU5_KEYS) {
      expect(page(out, `icons5/${key}.svg`)).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 16 16"/)
      expect(page(out, 'v5.css')).toContain(`.m5-${key} { background-image: url('icons5/${key}.svg'); }`)
    }
  })

  it('the pages the eight do not name stay, and the front page links them (decided 10.7)', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const front = page(out, 'index.html')
    const more = /<p class="foot q-more">(.*?)<\/p>/.exec(front)![1]!
    expect(more.startsWith(moreLine('Merge').replace("'", '&#39;'))).toBe(true)
    for (const [label, href] of [['Notebook', 'notebook/'], ['Obsessions', 'obsessions/'], ['Why?', 'why/'], ['Projects', 'projects/'], ['Places', 'places/']]) expect(more).toContain(`<a href="${href}">${label}</a>`)
    for (const named of ['Home', 'Journal', 'Notes', 'Workshop', 'Proposals', 'Under the hood']) expect(more).not.toContain(`>${named}</a>`)
    expect(front).toContain('<a href="under-the-hood/">Under the hood: the budget, the points and the numbers</a>')
  })
})

describe('a v4 world keeps the v4 menu', () => {
  it('the template world: the v4 icons and links, no v5 menu, no v5 file', () => {
    const world = mkdtempSync(join(tmpdir(), 'v4-world-'))
    cpSync(fileURLToPath(new URL('../../../templates/merge', import.meta.url)), world, { recursive: true })
    const out = mkdtempSync(join(tmpdir(), 'v4-out-'))
    renderSite(world, out, { now: new Date('2026-11-20T10:00:00Z'), gitLog: () => '', viewer: false })
    expect(filesUnder(out).filter((f) => f.startsWith('icons5/') || f.startsWith('quest'))).toEqual([])
    for (const f of filesUnder(out).filter((x) => x.endsWith('.html') && !x.startsWith('works/'))) {
      const html = page(out, f)
      expect(html, f).toContain('<nav class="icons" aria-label="Desktop"><a class="icon" href=')
      expect(html, f).toContain('<span class="icon-img ic-home" aria-hidden="true"></span><span>Home</span>')
      expect(html, f).not.toContain('m5')
      expect(html, f).not.toContain('v5.css')
      expect(html, f).toMatch(/<span class="tray">Merge · <time class="clock"/)
    }
  })

  it('a sample world with the switch off, too', () => {
    const world = copyOfSample('day-20')
    put(world, 'mind/config.json', { v5: { on: false } })
    const out = renderAt(world, 'day-20')
    const html = page(out, 'journal/index.html')
    expect(html).toContain('<span class="icon-img ic-journal" aria-hidden="true"></span><span>Journal</span>')
    expect(html).not.toContain('m5')
    expect(filesUnder(out).filter((f) => f.startsWith('icons5/') || f.startsWith('quest'))).toEqual([])
  })
})
