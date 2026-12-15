import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import { frontMatter, parseProposal } from '@forkling/schema'
import { buildSite } from '@forkling/site/build'
import { FIXTURES, materialize, readQaJson } from '../fixtures/fixtures.ts'
import { qaOut } from '../paths.ts'
import type { CheckResult } from '../report/finding.ts'
import type { Check } from '../run/check.ts'

/**
 * The pages of a v5 world (spec v5 section 7; lane H slice 7). For every fixture whose `forkling.json` has `dayOne`, the site is built
 * at the fixture's clock and checked against the world's own files:
 * - `page.v5-site-builds`: the build threw.
 * - `page.v5-page-missing`: a page the world's files call for is not there: the front page, the quest and its map, the proposals list
 *   and one page for each proposal file that reads, the field notes list and one page for each published note, one logbook page a day.
 * - `page.v5-dead-link`: a page links to, or loads, a file of the site that was not built.
 * - `page.v5-front-not-v5`: the front page is not the v5 one (it does not load `v5.css`).
 * It reads files only: no browser, no network. The 3D world is not built here, so links into `world/` are not followed.
 */

/** Whether a world folder is a v5 world: `dayOne` in its `forkling.json`. */
export const isV5World = (world: string): boolean => {
  try {
    return typeof (JSON.parse(readFileSync(join(world, 'forkling.json'), 'utf8')) as { dayOne?: unknown }).dayOne === 'string'
  } catch {
    return false
  }
}

const names = (dir: string, ext: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext) && !f.endsWith(`.check${ext}`)).map((f) => f.slice(0, -ext.length)).sort() : [])

/** The pages a v5 world's files call for, as paths in the built site, each with the world file it comes from. */
export function v5PagesWanted(world: string): { page: string; from: string }[] {
  const out = [
    { page: 'index.html', from: 'forkling.json' },
    { page: 'quest/index.html', from: 'forkling.json' },
  ]
  if (existsSync(join(world, 'quest/ways.json'))) out.push({ page: 'quest/ways/index.html', from: 'quest/ways.json' })
  const proposals = names(join(world, 'proposals'), '.md').filter((id) => parseProposal(readFileSync(join(world, 'proposals', `${id}.md`), 'utf8'))?.id === id)
  if (proposals.length > 0) out.push({ page: 'proposals/index.html', from: 'proposals/' })
  for (const id of proposals) out.push({ page: `proposals/${id}/index.html`, from: `proposals/${id}.md` })
  const notes = names(join(world, 'fieldnotes'), '.md').filter((id) => frontMatter(readFileSync(join(world, 'fieldnotes', `${id}.md`), 'utf8'))?.state === 'published')
  if (notes.length > 0) out.push({ page: 'fieldnotes/index.html', from: 'fieldnotes/' })
  for (const id of notes) out.push({ page: `fieldnotes/${id}/index.html`, from: `fieldnotes/${id}.md` })
  for (const date of names(join(world, 'journal'), '.md')) out.push({ page: `journal/${date}.html`, from: `journal/${date}.md` })
  return out
}

const htmlFiles = (dir: string, prefix = ''): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? htmlFiles(join(dir, e.name), `${prefix}${e.name}/`) : e.name.endsWith('.html') ? [`${prefix}${e.name}`] : []))

/** What a page links to or loads inside the site, as paths from the site's top. Other sites, anchors and the 3D world are left out. */
export function siteLinks(page: string, html: string): string[] {
  const out = new Set<string>()
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const raw = m[1]!.replace(/&amp;/g, '&').split('#')[0]!.split('?')[0]!
    if (raw === '' || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//') || raw.startsWith('/')) continue
    const at = posix.normalize(posix.join(posix.dirname(page), raw)).replace(/\/$/, '')
    if (at === '.' || at.startsWith('..') || at === 'world' || at.startsWith('world/')) continue
    out.add(at)
  }
  return [...out]
}

const built = (site: string, rel: string): boolean => {
  const full = join(site, ...rel.split('/'))
  if (!existsSync(full)) return false
  return statSync(full).isDirectory() ? existsSync(join(full, 'index.html')) : true
}

/** The findings over one built v5 site and the world it was built from. */
export function v5PageFindings(world: string, site: string, fixture: string): CheckResult[] {
  const out: CheckResult[] = []
  const add = (id: string, key: string, title: string, what: string, causes: string, where: string) => out.push({ id, fingerprint: `${id}|${fixture}|${key}`, severity: 'major', title, what, causes, evidence: [], fixKind: 'code', fixture, where })
  for (const want of v5PagesWanted(world)) {
    if (!built(site, want.page)) add('page.v5-page-missing', want.page, `The v5 site has no ${want.page}`, `The world has ${want.from}, and the built site has no ${want.page}.`, 'A visitor cannot read something Merge made or proposed, and a link to it leads nowhere.', want.from)
  }
  const front = join(site, 'index.html')
  if (existsSync(front) && !readFileSync(front, 'utf8').includes('v5.css')) add('page.v5-front-not-v5', 'index.html', 'The front page of a v5 world is not the v5 front page', 'The world has dayOne in forkling.json, and index.html does not load v5.css.', 'A visitor sees the old front page, without the quest.', 'forkling.json')
  for (const page of htmlFiles(site).sort()) {
    for (const link of siteLinks(page, readFileSync(join(site, ...page.split('/')), 'utf8'))) {
      if (!built(site, link)) add('page.v5-dead-link', `${page}|${link}`, `${page} links to ${link}, which the site does not have`, `${page} has a link or loads a file at ${link}; the built site has nothing there.`, 'A visitor who follows it gets an error page.', page)
    }
  }
  return out
}

/** Builds the site of one world at a fixed clock and checks its v5 pages. A build that throws is one finding. */
export function checkV5Pages(world: string, site: string, opts: { fixture: string; now: string }): CheckResult[] {
  rmSync(site, { recursive: true, force: true })
  try {
    buildSite(world, site, { now: new Date(opts.now), viewer: false, gitLog: () => '' })
  } catch (e) {
    return [
      {
        id: 'page.v5-site-builds',
        fingerprint: `page.v5-site-builds|${opts.fixture}`,
        severity: 'blocker',
        title: `The site of ${opts.fixture} does not build`,
        what: e instanceof Error ? e.message : String(e),
        causes: 'The pages workflow fails on such a world, and visitors keep seeing the last site that built.',
        evidence: [],
        fixKind: 'code',
        fixture: opts.fixture,
      },
    ]
  }
  return v5PageFindings(world, site, opts.fixture)
}

export const v5PagesCheck: Check = {
  id: 'page.v5-pages',
  area: 'page',
  title: 'Every v5 fixture world builds its site, with every page its files call for and no dead link',
  run: async () => {
    const out: CheckResult[] = []
    let walked = 0
    for (const name of FIXTURES) {
      const world = materialize(name, qaOut('fixtures', name, 'world'))
      if (!isV5World(world)) continue
      walked++
      out.push(...checkV5Pages(world, qaOut('site-v5', name), { fixture: name, now: readQaJson(name).now }))
    }
    // No v5 fixture is not a pass: the check then looked at nothing.
    if (walked === 0) throw new Error('no fixture world has dayOne, so no v5 page was checked')
    return out
  },
}
