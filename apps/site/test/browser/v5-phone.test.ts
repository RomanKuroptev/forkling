/// <reference lib="dom" />
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'
import { sampleClock, type SampleWorld } from '../../../../test/fixtures/v5/samples.ts'
import { buildSite } from '../../src/build.ts'
import { copyOfSample, put, readJsonFile } from '../v5-helpers.ts'

/**
 * The v5 pages in a real browser (decided 14: no page is wider than a 390-pixel screen; Roman's change 3 of 14 December 2026: a long
 * stamp such as WAITING FOR ROMAN never sits on the title beside it). The bundled Chromium first, then Chrome or Edge.
 * `FORKLING_BROWSER=0` skips these; `FORKLING_BROWSER=1` makes a missing browser a failure. No network: only files are loaded.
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

let browser: Browser | null = null
beforeAll(async () => {
  browser = await launch()
}, 60_000)
afterAll(async () => {
  await browser?.close()
})

async function open(out: string, rel: string, width: number): Promise<Page> {
  const context = await browser!.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' })
  await context.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()))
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

describe('the v5 pages in a browser', () => {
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
  ]
  it.each(pages)('%s: fits a 390 px screen, and no stamp sits on its title at 390 or 1280 px', async (_, make, rel) => {
    if (!browser) return
    const out = make()
    for (const width of [390, 1280]) {
      const page = await open(out, rel, width)
      if (width === 390) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      expect(await overlaps(page), `at ${width} px`).toEqual([])
      await page.context().close()
    }
  }, 60_000)

  it('the long stamp is really there, and wraps onto its own line on a phone', async () => {
    if (!browser) return
    const page = await open(longCase(), 'index.html', 390)
    const row = page.locator('.q-props li', { hasText: LONG_TITLE })
    expect(await row.locator('.stamp').textContent()).toBe('WAITING FOR ROMAN')
    const stamp = (await row.locator('.stamp').boundingBox())!
    const title = (await row.locator('.q-ptitle').boundingBox())!
    expect(title.y).toBeGreaterThanOrEqual(stamp.y + stamp.height - 0.5)
    await page.context().close()
  }, 60_000)

  it('the rent window and the logbook are the two big windows (change 2)', async () => {
    if (!browser) return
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

  it('day 1 on a phone is not an empty page: who Merge is fills the screen under the logbook (change 6)', async () => {
    if (!browser) return
    const page = await open(site('day-1'), 'index.html', 390)
    const who = (await page.locator('#who').boundingBox())!
    expect(who.height).toBeGreaterThan(300)
    expect(await page.locator('#who p').count()).toBe(3)
    await page.context().close()
  }, 60_000)
})
