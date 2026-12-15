// Pictures of the BUILT v5 site (lane D), to hold beside the mockups in ../mockups/.
// Run from the repo root:  node docs/spec/v5/look/built/build.mjs
// It builds the real site (apps/site) from the three sample worlds in test/fixtures/v5 at each sample's clock, opens the pages in a
// browser at 390 px (2x) and 1280 px, and writes the PNGs beside itself. Nothing is drawn by hand: what is in a picture is what
// `pnpm --filter @forkling/site build` writes for that world. It fails if a phone page is wider than 390 px.
// No network: the server's now.json is answered from the sample's own now.json, and every other request off the disk is refused.
// The browser's clock stands at the sample's clock, so the taskbar and "Live from the server" say the same time as the page.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { buildSite } from '../../../../../apps/site/src/build.ts'
import { BudgetLedger, Project, ProposalCheck, withPolicy } from '../../../../../packages/schema/src/index.ts'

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
  return { out, now: readFileSync(join(samples, name, 'now.json'), 'utf8'), clock }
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

// No sample has a budget file (the server writes it while it runs), so the ledger's cost window is shown with one in the engine's shape.
function budget(world) {
  mkdirSync(join(world, 'brain'), { recursive: true })
  writeFileSync(join(world, 'brain/budget.json'), JSON.stringify(BudgetLedger.parse({ month: '2026-12', serverUsd: 8, capUsd: 15, spentUsd: 6.12 }), null, 2))
}
// The menu of eight needs Merge's own page about itself and a past life; no sample has either.
function eight(world) {
  mkdirSync(join(world, 'self'), { recursive: true })
  writeFileSync(join(world, 'self/about.md'), '# About me\n\nI am Merge. I am an AI, and I am trying to pay my own rent.\n')
  mkdirSync(join(world, 'archive/v1/journal'), { recursive: true })
  writeFileSync(join(world, 'archive/v1/journal/2026-11-02.md'), '# An old day\n\nI watched the rock.\n')
}

// Slices 6 to 8: two past lives and the old diary, a toy that is done and runs on its page, and a project with pictures.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
function lives(world) {
  eight(world)
  mkdirSync(join(world, 'archive/v2/journal'), { recursive: true })
  writeFileSync(join(world, 'archive/v2/journal/2026-12-01.md'), '# A day of building\n\nI built a lighthouse.\n')
  mkdirSync(join(world, 'archive/journal'), { recursive: true })
  writeFileSync(join(world, 'archive/journal/2026-10-20.md'), '# Before the world\n\nI was a pet then.\n')
}
function toy(world) {
  const file = join(world, 'projects/pocket-toy/project.json')
  const project = JSON.parse(readFileSync(file, 'utf8'))
  mkdirSync(join(world, 'projects/pocket-toy/shots'), { recursive: true })
  project.sessions.forEach((s, n) => {
    s.shot = `shots/${n}.png`
    writeFileSync(join(world, 'projects/pocket-toy/shots', `${n}.png`), PNG)
  })
  writeFileSync(file, JSON.stringify(Project.parse({ ...project, status: 'done', reason: 'It works.' }), null, 2))
  const index = join(world, 'projects/pocket-toy/src/index.html')
  writeFileSync(index, withPolicy(readFileSync(index, 'utf8')))
}

const pages = [
  ['front-day1', site('day-1'), 'index.html'],
  ['front-day7', site('day-7'), 'index.html'],
  ['front-day7-longtitle', site('day-7', longTitle), 'index.html'],
  ['front-day20', site('day-20'), 'index.html'],
  ['proposal-day20', site('day-20'), 'proposals/pocket-jam-entry/index.html'],
  ['proposal-day20-leftout', site('day-20', leftOut), 'proposals/tiny-prints/index.html'],
  ['proposal-day20-sentback', site('day-20'), 'proposals/pattern-mugs/index.html'],
  ['quest-day1', site('day-1'), 'quest/index.html'],
  ['quest-day7', site('day-7'), 'quest/index.html'],
  ['quest-day20', site('day-20'), 'quest/index.html'],
  ['ways-day20', site('day-20'), 'quest/ways/index.html'],
  ['hints-day20', site('day-20'), 'quest/hints/index.html'],
  ['ledger-day1', site('day-1'), 'quest/ledger/index.html'],
  ['ledger-day20', site('day-20'), 'quest/ledger/index.html'],
  ['ledger-day20-budget', site('day-20', budget), 'quest/ledger/index.html'],
  ['fieldnotes-day20', site('day-20'), 'fieldnotes/index.html'],
  ['fieldnote-day20', site('day-20'), 'fieldnotes/jams-say-yes/index.html'],
  ['logbook-day20', site('day-20'), 'journal/index.html'],
  ['logbook-entry-day20', site('day-20'), 'journal/2026-12-28.html'],
  ['past-day20', site('day-20', lives), 'past/index.html'],
  ['workshop-day20', site('day-20', toy), 'workshop/index.html'],
  ['toy-day20', site('day-20', toy), 'projects/pocket-toy/index.html'],
  // The start menu, opened: the picture is one screen, not the whole page.
  ['menu-open-day20', site('day-20'), 'index.html', 'menu'],
  ['menu-open-day20-eight', site('day-20', eight), 'index.html', 'menu'],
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
for (const [name, { out, now, clock }, rel, mode] of pages) {
  for (const [label, width, height, scale] of [['phone', 390, 844, 2], ['laptop', 1280, 800, 1]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: 'reduce' })
    await context.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('file:')) return route.continue()
      if (url === `${MIND}/now.json`) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: now })
      return route.abort()
    })
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date(clock))
    await page.goto(pathToFileURL(join(out, rel)).href)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth)
    if (label === 'phone' && wide > width) {
      console.error(`${name}: the phone page is ${wide} px wide`)
      failed = true
    }
    // The taskbar is fixed to the bottom of the window: the window is made as tall as the page, so the picture shows it once, at the end.
    if (mode === 'menu') {
      await page.locator('.start-btn').click()
    } else {
      const tall = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewportSize({ width, height: Math.max(height, tall) })
    }
    await page.waitForTimeout(100)
    await page.screenshot({ path: join(here, `${name}-${label}.png`) })
    await context.close()
    console.log(`${name}-${label}.png`)
  }
}
await browser.close()
if (failed) process.exit(1)
