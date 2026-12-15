/// <reference lib="dom" />
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'
import { BudgetLedger, withPolicy } from '@forkling/schema'
import { sampleClock, type SampleWorld } from '../../../../test/fixtures/v5/samples.ts'
import { buildSite } from '../../src/build.ts'
import { copyOfSample, filesUnder, put, readJsonFile } from '../v5-helpers.ts'

/**
 * The v5 pages in a real browser (decided 14: no page is wider than a 390-pixel screen; Roman's change 3 of 14 December 2026: a long
 * stamp such as WAITING FOR ROMAN never sits on the title beside it). The bundled Chromium first, then Chrome or Edge.
 * No network: only files are loaded, and the server's `now.json` is answered by the test where a test needs it.
 *
 * A browser that is missing never passes for a check that ran. `FORKLING_BROWSER=1` (the `browser` job of CI, which installs Chromium)
 * makes a missing browser a failure of this file. Without it, on a machine with no browser, every test here is reported as SKIPPED.
 * `FORKLING_BROWSER=0` skips them on purpose.
 */
async function launch(): Promise<Browser | null> {
  if (process.env.FORKLING_BROWSER === '0') return null
  const { chromium } = await import('playwright')
  for (const options of [{}, { channel: 'chrome' as const }, { channel: 'msedge' as const }]) {
    try {
      return await chromium.launch(options)
    } catch {
      // try the next one
    }
  }
  if (process.env.FORKLING_BROWSER === '1') throw new Error('FORKLING_BROWSER=1, but no Chromium, Chrome or Edge could be started')
  return null
}

const LONG_TITLE = 'Sell tiny printable puzzle sheets in a small shop every week'
const LONG_OWNER = 'Maximilianalexanderthegreatest'

function site(name: SampleWorld, change?: (world: string) => void): string {
  const world = copyOfSample(name)
  change?.(world)
  const out = mkdtempSync(join(tmpdir(), `v5-browser-${name}-`))
  buildSite(world, out, { now: new Date(sampleClock(name)), gitLog: () => '', viewer: false })
  return out
}
/** Day 7 with the longest title a proposal may have on the waiting proposal, and optionally the longest owner name. */
const longCase = (owner?: string) =>
  site('day-7', (world) => {
    put(world, 'proposals/tiny-prints.md', readFileSync(join(world, 'proposals/tiny-prints.md'), 'utf8').replace('title: "Sell tiny printable puzzles"', `title: ${JSON.stringify(LONG_TITLE)}`))
    if (owner) put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), ownerName: owner })
  })

const browser: Browser | null = await launch()
afterAll(async () => {
  await browser?.close()
})
const MIND = 'https://merge-mind.example.org'

async function open(out: string, rel: string, width: number, o: { height?: number; now?: unknown } = {}): Promise<Page> {
  const context = await browser!.newContext({ viewport: { width, height: o.height ?? 844 }, reducedMotion: 'reduce' })
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith('file:')) return route.continue()
    if (o.now !== undefined && url === `${MIND}/now.json`) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(o.now) })
    return route.abort()
  })
  const page = await context.newPage()
  await page.goto(pathToFileURL(join(out, rel)).href)
  await page.evaluate(() => document.fonts.ready)
  return page
}

/** For every row of a stamp and a title: the two boxes share no pixel, and both lie inside the row. */
const overlaps = (page: Page) =>
  page.evaluate(() => {
    const bad: string[] = []
    for (const row of Array.from(document.querySelectorAll('.q-props li, .q-phead'))) {
      const stamp = row.querySelector('.stamp')?.getBoundingClientRect()
      const title = (row.querySelector('.q-ptitle') ?? row.querySelector('span:last-child'))?.getBoundingClientRect()
      const box = row.getBoundingClientRect()
      if (!stamp || !title) continue
      const apart = stamp.right <= title.left + 0.5 || title.right <= stamp.left + 0.5 || stamp.bottom <= title.top + 0.5 || title.bottom <= stamp.top + 0.5
      const inside = stamp.left >= box.left - 0.5 && stamp.right <= box.right + 0.5 && title.right <= box.right + 0.5
      if (!apart || !inside) bad.push(`${row.textContent ?? ''}`.trim().slice(0, 60))
    }
    return bad
  })

/** Day 20 with a budget file, so the ledger has every window it can have. */
const withBudget = () => site('day-20', (world) => put(world, 'brain/budget.json', BudgetLedger.parse({ month: '2026-12', serverUsd: 8, capUsd: 15, spentUsd: 6.12, history: [{ month: '2026-11', spentUsd: 12.4, calls: 900 }] })))

describe.skipIf(!browser)('the v5 pages in a browser', () => {
  const pages: [string, () => string, string][] = [
    ['front, day 1', () => site('day-1'), 'index.html'],
    ['front, day 7', () => site('day-7'), 'index.html'],
    ['front, day 20', () => site('day-20'), 'index.html'],
    ['front, a long title waiting', () => longCase(), 'index.html'],
    ['front, a long title and a long owner name', () => longCase(LONG_OWNER), 'index.html'],
    ['the list of proposals, long title and owner', () => longCase(LONG_OWNER), 'proposals/index.html'],
    ['a proposal, long title and owner', () => longCase(LONG_OWNER), 'proposals/tiny-prints/index.html'],
    ['a proposal on trial', () => site('day-20'), 'proposals/pocket-jam-entry/index.html'],
    ['a proposal sent back', () => site('day-20'), 'proposals/pattern-mugs/index.html'],
    ['the quest, day 1', () => site('day-1'), 'quest/index.html'],
    ['the quest, day 7', () => site('day-7'), 'quest/index.html'],
    ['the quest, day 20', () => site('day-20'), 'quest/index.html'],
    ['the quest, long title and owner', () => longCase(LONG_OWNER), 'quest/index.html'],
    ['the map of ways', () => site('day-20'), 'quest/ways/index.html'],
    ['hints and answers', () => site('day-20'), 'quest/hints/index.html'],
    ['the ledger, day 1', () => site('day-1'), 'quest/ledger/index.html'],
    ['the ledger, day 20 with a budget', withBudget, 'quest/ledger/index.html'],
    ['the ledger, long owner', () => longCase(LONG_OWNER), 'quest/ledger/index.html'],
    ['a v4 kind of page under the v5 menu: the logbook', () => site('day-20'), 'journal/index.html'],
  ]
  it.each(pages)('%s: fits a 390 px screen, and no stamp sits on its title at 390 or 1280 px', async (_, make, rel) => {
    const out = make()
    for (const width of [390, 1280]) {
      const page = await open(out, rel, width)
      if (width === 390) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      expect(await overlaps(page), `at ${width} px`).toEqual([])
      await page.context().close()
    }
  }, 60_000)

  it('the long stamp is really there, and wraps onto its own line on a phone', async () => {
    const page = await open(longCase(), 'index.html', 390)
    const row = page.locator('.q-props li', { hasText: LONG_TITLE })
    expect(await row.locator('.stamp').textContent()).toBe('WAITING FOR ROMAN')
    const stamp = (await row.locator('.stamp').boundingBox())!
    const title = (await row.locator('.q-ptitle').boundingBox())!
    expect(title.y).toBeGreaterThanOrEqual(stamp.y + stamp.height - 0.5)
    await page.context().close()
  }, 60_000)

  it('the rent window and the logbook are the two big windows (change 2)', async () => {
    const page = await open(site('day-20'), 'index.html', 1280)
    const size = (sel: string) => page.evaluate((s) => parseFloat(getComputedStyle(document.querySelector(s)!).fontSize), sel)
    const top = (sel: string) => page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top, sel)
    const small = Math.max(await size('#proposals .w95-body'), await size('#notebox .w95-body'))
    expect(await size('#logbook .q-log')).toBeGreaterThan(small)
    expect(await size('#rent .q-rest')).toBeGreaterThan(small)
    expect(await size('#rent .q-amount strong')).toBeGreaterThan(small)
    // Side by side at the top of the desk, with everything else under them.
    expect(Math.abs((await top('#rent')) - (await top('#logbook')))).toBeLessThan(2)
    for (const id of ['#live', '#proposals', '#notebox']) expect(await top(id)).toBeGreaterThan(await top('#rent'))
    await page.context().close()
  }, 60_000)

  it('day 20 on a laptop: the two columns end near each other, with the notes in the left one; on a phone the notes are last', async () => {
    const out = site('day-20')
    const laptop = await open(out, 'index.html', 1280)
    const box = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!
    const a = await box(laptop, '.q-desk .col-a')
    const b = await box(laptop, '.q-desk .col-b')
    // The left column used to end about 700 px above the right one.
    expect(Math.abs(a.y + a.height - (b.y + b.height))).toBeLessThan(250)
    const notes = await box(laptop, '#notebox')
    expect(notes.x).toBeLessThan(b.x)
    expect(notes.y).toBeGreaterThan((await box(laptop, '#live')).y)
    await laptop.context().close()
    const phone = await open(out, 'index.html', 390)
    const tops = await phone.evaluate(() => Array.from(document.querySelectorAll('.q-desk .w95')).map((w) => ({ id: w.id, top: w.getBoundingClientRect().top })).sort((x, y) => x.top - y.top).map((w) => w.id))
    expect(tops).toEqual(['rent', 'live', 'logbook', 'rows', 'proposals', 'notebox'])
    await phone.context().close()
    // Days 1 and 7 too: neither column ends far under the other, and the notes are last on a phone.
    for (const name of ['day-1', 'day-7'] as const) {
      const o = site(name)
      const wide = await open(o, 'index.html', 1280)
      const l = await box(wide, '.q-desk .col-a')
      const r = await box(wide, '.q-desk .col-b')
      expect(Math.abs(l.y + l.height - (r.y + r.height)), name).toBeLessThan(250)
      await wide.context().close()
      const small = await open(o, 'index.html', 390)
      const last = await small.evaluate(() => Array.from(document.querySelectorAll('.q-desk .w95')).sort((x, y) => y.getBoundingClientRect().top - x.getBoundingClientRect().top)[0]!.id)
      expect(last, name).toBe('notebox')
      await small.context().close()
    }
  }, 60_000)

  it('on a phone every stamp has its own line above its title, on the front page, the quest and the lists', async () => {
    const out = site('day-20')
    for (const rel of ['index.html', 'quest/index.html', 'proposals/index.html', 'proposals/pocket-jam-entry/index.html']) {
      const page = await open(out, rel, 390)
      const beside = await page.evaluate(() => {
        const bad: string[] = []
        for (const row of Array.from(document.querySelectorAll('.q-props li, .q-phead'))) {
          const stamp = row.querySelector(':scope > .stamp, :scope > .chip')?.getBoundingClientRect()
          const next = row.querySelector(':scope > .stamp, :scope > .chip')?.nextElementSibling?.getBoundingClientRect()
          if (stamp && next && next.top < stamp.bottom - 0.5) bad.push(`${row.textContent ?? ''}`.trim().slice(0, 50))
        }
        return { bad, rows: document.querySelectorAll('.q-props li > .stamp, .q-props li > .chip, .q-phead > .stamp').length }
      })
      expect(beside.rows, rel).toBeGreaterThan(0)
      expect(beside.bad, rel).toEqual([])
      // A row is as tall as its stamp and its words, with no empty room between them.
      const gaps = await page.evaluate(() => Array.from(document.querySelectorAll('.q-props li, .q-phead')).filter((row) => { const kids = Array.from(row.children).map((k) => k.getBoundingClientRect()); return kids.some((k, n) => n > 0 && k.top - kids[n - 1]!.bottom > 12) }).length)
      expect(gaps, rel).toBe(0)
      await page.context().close()
    }
    // The stamp of a trial on the front page is the cyan ON TRIAL of every other page.
    const front = await open(out, 'index.html', 390)
    expect(await front.locator('#rows .stamp.s-trial').allTextContents()).toEqual(['ON TRIAL', 'ON TRIAL'])
    const colour = (sel: string, p: Page) => p.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor)
    const quest = await open(out, 'quest/index.html', 390)
    expect(await colour('#rows .stamp.s-trial', front)).toBe(await colour('#trials .stamp.s-trial', quest))
    // On the quest page too a trial's stamp is above its title.
    const trials = await quest.locator('.q-trial').evaluateAll((els) => els.map((t) => t.querySelector('.stamp')!.getBoundingClientRect().bottom <= t.querySelector('.q-ttl')!.getBoundingClientRect().top + 0.5))
    expect(trials).toEqual([true, true])
    await front.context().close()
    await quest.context().close()
  }, 60_000)

  it('a source’s link starts on the line its quote ends on, on a phone and on a laptop', async () => {
    const out = site('day-20')
    for (const rel of ['proposals/pocket-jam-entry/index.html', 'proposals/pattern-mugs/index.html', 'fieldnotes/jams-say-yes/index.html']) {
      for (const width of [390, 1280]) {
        const page = await open(out, rel, width)
        const apart = await page.evaluate(() =>
          Array.from(document.querySelectorAll('.q-quote a')).filter((a) => {
            const before = a.previousSibling
            if (!before) return true
            const range = document.createRange()
            range.selectNodeContents(before)
            const lines = Array.from(range.getClientRects())
            // The link's first box starts above the bottom of the quote's last line: the same line.
            return a.getClientRects()[0]!.top >= lines[lines.length - 1]!.bottom - 1
          }).length,
        )
        expect(await page.locator('.q-quote a').count(), rel).toBeGreaterThan(0)
        expect(apart, `${rel} at ${width} px`).toBe(0)
        await page.context().close()
      }
    }
  }, 60_000)

  it('day 1 on a phone is not an empty page: who Merge is fills the screen under the logbook (change 6)', async () => {
    const page = await open(site('day-1'), 'index.html', 390)
    const who = (await page.locator('#who').boundingBox())!
    expect(who.height).toBeGreaterThan(300)
    expect(await page.locator('#who p').count()).toBe(3)
    await page.context().close()
  }, 60_000)

  it('the menu on a phone: all eight entries, each with its icon, inside the screen above the taskbar', async () => {
    const out = site('day-20', (world) => {
      put(world, 'self/about.md', '# About me\n\nI am Merge.\n')
      put(world, 'archive/v1/journal/2026-11-02.md', '# An old day\n\nI watched the rock.\n')
    })
    // 390 by 667: the shortest phone the menu must fit.
    const page = await open(out, 'index.html', 390, { height: 667 })
    expect(await page.locator('.menu.m5').isVisible()).toBe(false)
    await page.locator('.start-btn').click()
    const menu = page.locator('.menu.m5')
    expect(await menu.isVisible()).toBe(true)
    expect(await menu.locator('a').allTextContents()).toEqual(['World', 'Quest', 'Logbook', 'Proposals', 'Workshop', 'Notes', 'Who am I', 'Past lives'])
    const box = (await menu.boundingBox())!
    const bar = (await page.locator('.taskbar').boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 6)
    for (const a of await menu.locator('a').all()) {
      const row = (await a.boundingBox())!
      expect(row.height).toBeGreaterThanOrEqual(44)
      const icon = await a.locator('.m5-ic').evaluate((el) => ({ w: el.getBoundingClientRect().width, image: getComputedStyle(el).backgroundImage }))
      expect(icon.w).toBe(28)
      expect(icon.image).toMatch(/icons5\/[a-z]+\.svg/)
    }
    // Every icon file is really there: the browser loaded each one.
    const loaded = await page.evaluate(() => Promise.all(Array.from(document.querySelectorAll('.menu.m5 .m5-ic')).map((el) => new Promise<boolean>((done) => { const img = new Image(); img.onload = () => done(img.naturalWidth > 0); img.onerror = () => done(false); img.src = getComputedStyle(el).backgroundImage.slice(5, -2) }))))
    expect(loaded).toEqual(Array(8).fill(true))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    // On a phone the column of icons is not drawn: the menu is the way round.
    expect(await page.locator('.icons.m5').isVisible()).toBe(false)
    await page.context().close()
  }, 60_000)

  it('the menu on a laptop: one column of icons to the left of the page, the current page marked', async () => {
    const page = await open(site('day-20'), 'quest/index.html', 1280)
    const boxes = await page.locator('.icons.m5 .icon').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: r.y, bottom: r.bottom } }))
    expect(boxes).toHaveLength(6)
    expect(new Set(boxes.map((b) => b.x)).size).toBe(1)
    for (let n = 1; n < boxes.length; n++) expect(boxes[n]!.y).toBeGreaterThanOrEqual(boxes[n - 1]!.bottom)
    const main = (await page.locator('main.bare').boundingBox())!
    expect(boxes[0]!.x).toBeLessThan(main.x)
    expect(await page.locator('.icons.m5 .icon[aria-current]').textContent()).toBe('Quest')
    expect(await page.locator('.m5-page').textContent()).toBe('Quest')
    await page.context().close()
  }, 60_000)

  it('the taskbar on a phone: the start button, the page and the clock side by side, none on another', async () => {
    const page = await open(site('day-20'), 'quest/ledger/index.html', 390)
    const parts = await Promise.all(['.start-btn', '.m5-page', '.tray'].map(async (sel) => (await page.locator(`.taskbar ${sel}`).boundingBox())!))
    for (let n = 1; n < parts.length; n++) expect(parts[n]!.x).toBeGreaterThanOrEqual(parts[n - 1]!.x + parts[n - 1]!.width - 0.5)
    expect(parts[2]!.x + parts[2]!.width).toBeLessThanOrEqual(390)
    expect(await page.locator('.taskbar .tray').textContent()).toMatch(/^\d\d:\d\d Stockholm$/)
    await page.context().close()
  }, 60_000)

  it('the live line: the server’s time in Stockholm time, the plain line, and the thought of that day', async () => {
    const world = (name: SampleWorld) => {
      const w = copyOfSample(name)
      const out = mkdtempSync(join(tmpdir(), `v5-browser-live-${name}-`))
      buildSite(w, out, { now: new Date(sampleClock(name)), gitLog: () => '', viewer: false, mindUrl: MIND, turnstileSiteKey: '1x00000000000000000000AA' })
      return out
    }
    const now = JSON.parse(readFileSync(new URL('../../../../test/fixtures/v5/day-1/now.json', import.meta.url), 'utf8')) as Record<string, unknown>
    const page = await open(world('day-1'), 'index.html', 390, { now })
    await page.waitForFunction(() => document.getElementById('live-badge')?.textContent === 'LIVE')
    expect(await page.locator('#live-status').textContent()).toBe('Live from the server, updated 14:00 Stockholm.')
    expect(await page.locator('#live-plain').textContent()).toBe('searching for ways to earn')
    expect(await page.locator('#live-thought').textContent()).toBe('\u201cWho pays for something small that says an AI made it?\u201d')
    await page.context().close()
    // The same moment written by a server that keeps UTC, in summer: 12:30 UTC is 14:30 in Stockholm.
    const summer = await open(world('day-1'), 'index.html', 390, { now: { ...now, updatedAt: '2026-07-01T12:30:00.000Z' } })
    await summer.waitForFunction(() => document.getElementById('live-badge')?.textContent === 'LIVE')
    expect(await summer.locator('#live-status').textContent()).toBe('Live from the server, updated 14:30 Stockholm.')
    await summer.context().close()
  }, 60_000)
})

// A real 1 by 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')

/**
 * Day 20 with everything a v5 world can have that the sample lacks: Merge's page about itself, two past lives and the old diary, a
 * budget file, a toy that is done and runs on its page, a project with pictures, and a caption with no sentence end.
 */
const fullWorld = () =>
  site('day-20', (world) => {
    put(world, 'self/about.md', '# About me\n\nI am Merge. I am an AI, and I am trying to pay my own rent.\n')
    put(world, 'archive/v1/journal/2026-11-02.md', '# An old day\n\nI watched the rock.\n')
    put(world, 'archive/v2/journal/2026-12-01.md', '# A day of building\n\nI built a lighthouse.\n')
    put(world, 'archive/journal/2026-10-20.md', '# Before the world\n\nI was a pet then.\n')
    put(world, 'brain/budget.json', BudgetLedger.parse({ month: '2026-12', serverUsd: 8, capUsd: 15, spentUsd: 6.12, history: [{ month: '2026-11', spentUsd: 12.4, calls: 900 }] }))
    const file = 'projects/pocket-toy/project.json'
    const project = readJsonFile(world, file) as { sessions: Record<string, unknown>[] }
    // 133 characters with no sentence end: a session's caption may be 140, and a tile shows 100.
    const long = 'A dot that follows your thumb and leaves a trail that fades after three seconds and then comes back as a ring around your first touch'
    put(world, file, { ...project, status: 'done', reason: 'It works.', sessions: project.sessions.map((s, n) => ({ ...s, shot: `shots/${n}.png`, ...(n === 1 ? { caption: long } : {}) })) })
    for (const n of [0, 1]) put(world, `projects/pocket-toy/shots/${n}.png`, PNG as unknown as string)
    put(world, 'projects/pocket-toy/src/index.html', withPolicy(readFileSync(join(world, 'projects/pocket-toy/src/index.html'), 'utf8')))
  })

/** Every page of a built site that a visitor opens: not a work's or a project's own files, which run inside a frame. */
const visitorPages = (out: string) => filesUnder(out).filter((f) => f.endsWith('.html') && !/^(works|projects\/[^/]+\/src|world)\//.test(f))

describe.skipIf(!browser)('slice 9: no page of a v5 site is wider than a 390 px screen', () => {
  const sites: [string, () => string][] = [
    ['day 1', () => site('day-1')],
    ['day 7', () => site('day-7')],
    ['day 20', () => site('day-20')],
    ['day 20 with everything', fullWorld],
    ['day 7, the longest title and owner name', () => longCase(LONG_OWNER)],
  ]
  it.each(sites)('%s: every page', async (_, make) => {
    const out = make()
    const pages = visitorPages(out)
    expect(pages.length).toBeGreaterThanOrEqual(15)
    const context = await browser!.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
    await context.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()))
    const page = await context.newPage()
    const wide: string[] = []
    const broken: string[] = []
    const cut: string[] = []
    for (const rel of pages) {
      await page.goto(pathToFileURL(join(out, rel)).href)
      await page.evaluate(() => document.fonts.ready)
      const width = await page.evaluate(() => document.documentElement.scrollWidth)
      if (width > 390) wide.push(`${rel}: ${width} px`)
      // The start button's label is on one line, whatever the page is called: its words make one box, not two.
      const lines = await page.evaluate(() => {
        const btn = document.querySelector('.taskbar .start-btn')
        const text = btn && Array.from(btn.childNodes).find((n) => n.nodeType === 3)
        if (!btn || !text) return -1
        const range = document.createRange()
        range.selectNodeContents(text)
        return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size
      })
      if (lines !== 1) broken.push(`${rel}: the start button's label is on ${lines} lines`)
      // No window's title is cut with an ellipsis.
      for (const t of await page.evaluate(() => Array.from(document.querySelectorAll('.w95 > .title h2')).filter((h) => h.scrollWidth > h.clientWidth).map((h) => h.textContent ?? ''))) cut.push(`${rel}: "${t}"`)
    }
    await context.close()
    expect(wide).toEqual([])
    expect(broken).toEqual([])
    expect(cut).toEqual([])
  }, 240_000)

  it('the pages of slices 6 to 8 are among them', () => {
    const pages = visitorPages(fullWorld())
    for (const rel of ['fieldnotes/index.html', 'fieldnotes/jams-say-yes/index.html', 'journal/2026-12-28.html', 'past/index.html', 'v1/index.html', 'v2/index.html', 'v2/journal/2026-12-01.html', 'archive/index.html', 'workshop/index.html', 'gallery/index.html', 'projects/pocket-toy/index.html', 'about/index.html', 'quest/ledger/index.html']) expect(pages, rel).toContain(rel)
  })

  it('a toy’s frame is 640 px wide to the toy and scaled to the phone’s screen; on a laptop it is not scaled', async () => {
    const out = fullWorld()
    const phone = await open(out, 'projects/pocket-toy/index.html', 390)
    await phone.waitForFunction(() => document.querySelector('.work-frame')?.classList.contains('scaled'))
    const f = await phone.locator('.work-frame iframe').evaluate((el) => ({ layout: (el as HTMLElement).offsetWidth, shown: el.getBoundingClientRect().width, right: el.getBoundingClientRect().right, bottom: el.getBoundingClientRect().bottom, box: el.parentElement!.getBoundingClientRect().bottom }))
    expect(f.layout).toBe(640)
    expect(f.shown).toBeLessThanOrEqual(390)
    expect(f.right).toBeLessThanOrEqual(390)
    // The box is as tall as the scaled frame: nothing under it is covered, and no gap of the unscaled height is left.
    expect(Math.abs(f.box - f.bottom)).toBeLessThan(3)
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await phone.context().close()
    const laptop = await open(out, 'projects/pocket-toy/index.html', 1280)
    await laptop.waitForTimeout(100)
    // The sample toy is loaded in its frame. It is a bare canvas that draws nothing, so the frame is white: that is the toy, not a
    // page that failed to load.
    const toy = laptop.frames().find((f) => f.url().endsWith('/projects/pocket-toy/src/index.html'))
    expect(toy).toBeDefined()
    expect(await toy!.title()).toBe('Pocket toy')
    expect(await toy!.locator('canvas').count()).toBe(1)
    expect(await toy!.locator('script').count()).toBe(0)
    // The timelapse: no marker at the foot of a picture; the number begins the caption's own line.
    const steps = await laptop.locator('.timelapse .session').evaluateAll((els) => els.map((li) => ({ marker: getComputedStyle(li).listStyleType, before: getComputedStyle(li.querySelector('p:last-child')!, '::before').content, pic: li.querySelector('img')!.getBoundingClientRect().bottom, cap: li.querySelector('p:last-child')!.getBoundingClientRect().top })))
    expect(steps).toHaveLength(2)
    for (const s of steps) {
      expect(s.marker).toBe('none')
      expect(s.before).toBe('counter(lapse) ". "')
      expect(s.cap).toBeGreaterThanOrEqual(s.pic)
    }
    expect(await laptop.locator('.work-frame').evaluate((el) => el.classList.contains('scaled'))).toBe(false)
    expect(await laptop.locator('.work-frame iframe').evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(600)
    await laptop.context().close()
  }, 60_000)

  it('a caption with no sentence end opens on a tap, and the row of a trial keeps its button inside the screen', async () => {
    const out = fullWorld()
    const shop = await open(out, 'workshop/index.html', 390)
    const box = shop.locator('details.q-cap').first()
    expect(await box.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)
    await box.locator('summary').click()
    expect(await box.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true)
    expect(await shop.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shop.context().close()
    const front = await open(out, 'index.html', 390)
    for (const b of await front.locator('#rows .btn').all()) {
      const r = (await b.boundingBox())!
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.x + r.width).toBeLessThanOrEqual(390)
    }
    expect(await overlaps(front)).toEqual([])
    await front.context().close()
  }, 60_000)
})
