// Pictures of the BUILT v5 site (lane D), to hold beside the mockups in ../mockups/.
// Run from the repo root:  node docs/spec/v5/look/built/build.mjs
// It builds the real site (apps/site) from the three sample worlds in test/fixtures/v5 at each sample's clock, opens the pages in a
// browser at 390 px (2x) and 1280 px, and writes the PNGs beside itself. Nothing is drawn by hand: what is in a picture is what
// `pnpm --filter @forkling/site build` writes for that world. It fails if a phone page is wider than 390 px.
// No network: the server's now.json is answered from the sample's own now.json, and every other request off the disk is refused.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { buildSite } from '../../../../../apps/site/src/build.ts'
import { ProposalCheck } from '../../../../../packages/schema/src/index.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../../../..')
const samples = join(root, 'test/fixtures/v5')
const MIND = 'https://merge-mind.example.org'

function site(name, change) {
  const world = mkdtempSync(join(tmpdir(), `built-${name}-world-`))
  cpSync(join(samples, name, 'world'), world, { recursive: true })
  if (change) change(world)
  const out = mkdtempSync(join(tmpdir(), `built-${name}-site-`))
  const clock = JSON.parse(readFileSync(join(samples, name, 'sample.json'), 'utf8')).clock
  buildSite(world, out, { now: new Date(clock), gitLog: () => '', viewer: true, mindUrl: MIND, turnstileSiteKey: '1x00000000000000000000AA' })
  return { out, now: readFileSync(join(samples, name, 'now.json'), 'utf8') }
}

// A check with things left out and a waiting proposal with a long title: the two cases Roman asked to see (changes 3 and 7).
function leftOut(world) {
  const file = join(world, 'proposals/tiny-prints.check.json')
  const check = ProposalCheck.parse(JSON.parse(readFileSync(file, 'utf8')))
  writeFileSync(file, JSON.stringify(ProposalCheck.parse({ ...check, review: { ...check.review, omissions: ['The shop takes a fee from every sale.', 'A seller must prove who they are before the first payout.', 'Payouts go to a bank account, once a month.'] } }), null, 2))
}
function longTitle(world) {
  const file = join(world, 'proposals/tiny-prints.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace('title: "Sell tiny printable puzzles"', 'title: "Sell tiny printable puzzle sheets in a small shop every week"'))
}

const pages = [
  ['front-day1', site('day-1'), 'index.html'],
  ['front-day7', site('day-7'), 'index.html'],
  ['front-day7-longtitle', site('day-7', longTitle), 'index.html'],
  ['front-day20', site('day-20'), 'index.html'],
  ['proposal-day20', site('day-20'), 'proposals/pocket-jam-entry/index.html'],
  ['proposal-day20-leftout', site('day-20', leftOut), 'proposals/tiny-prints/index.html'],
  ['proposal-day20-sentback', site('day-20'), 'proposals/pattern-mugs/index.html'],
]

const { chromium } = createRequire(join(root, 'apps/site/package.json'))('playwright')
let browser
for (const options of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) {
  try {
    browser = await chromium.launch(options)
    break
  } catch {
    // try the next one
  }
}
if (!browser) throw new Error('no Chromium, Chrome or Edge could be started')
let failed = false
for (const [name, { out, now }, rel] of pages) {
  for (const [label, width, height, scale] of [['phone', 390, 844, 2], ['laptop', 1280, 800, 1]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: 'reduce' })
    await context.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('file:')) return route.continue()
      if (url === `${MIND}/now.json`) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: now })
      return route.abort()
    })
    const page = await context.newPage()
    await page.goto(pathToFileURL(join(out, rel)).href)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth)
    if (label === 'phone' && wide > width) {
      console.error(`${name}: the phone page is ${wide} px wide`)
      failed = true
    }
    // The taskbar is fixed to the bottom of the window: the window is made as tall as the page, so the picture shows it once, at the end.
    const tall = await page.evaluate(() => document.documentElement.scrollHeight)
    await page.setViewportSize({ width, height: Math.max(height, tall) })
    await page.waitForTimeout(100)
    await page.screenshot({ path: join(here, `${name}-${label}.png`) })
    await context.close()
    console.log(`${name}-${label}.png`)
  }
}
await browser.close()
if (failed) process.exit(1)
