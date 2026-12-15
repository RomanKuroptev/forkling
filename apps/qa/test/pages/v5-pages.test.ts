import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fastChecks } from '../../src/fast.ts'
import { FIXTURES, materialize, readQaJson } from '../../src/fixtures/fixtures.ts'
import { checkV5Pages, isV5World, siteLinks, v5PageFindings, v5PagesCheck, v5PagesWanted } from '../../src/pages/v5.ts'

/**
 * The v5 page check (lane H slice 7): the site of the v5 fixture world builds with every page its files call for and no dead link,
 * and each planted flaw is a finding.
 */

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), `qa-${name}-`))
  roots.push(d)
  return d
}
const NOW = readQaJson('v5-day-20').now
const world = () => materialize('v5-day-20', join(temp('v5-world'), 'world'))

describe('the v5 page check', { timeout: 120_000 }, () => {
  it('is one of the fast checks, and only v5-day-20 among the fixtures is a v5 world', () => {
    expect(fastChecks).toContain(v5PagesCheck)
    expect(FIXTURES.filter((name) => isV5World(materialize(name, join(temp(name), 'world'))))).toEqual(['v5-day-20'])
  })

  it('finds nothing in the v5 fixture world', () => {
    const w = world()
    const site = join(temp('v5-site'), 'site')
    expect(checkV5Pages(w, site, { fixture: 'v5-day-20', now: NOW })).toEqual([])
    // It looked at something: the pages the world calls for are there.
    const wanted = v5PagesWanted(w).map((p) => p.page)
    for (const page of ['index.html', 'quest/index.html', 'quest/ways/index.html', 'proposals/index.html', 'proposals/pocket-jam-entry/index.html', 'proposals/pattern-mugs/index.html', 'fieldnotes/jams-say-yes/index.html', 'journal/2026-12-28.html']) {
      expect(wanted, page).toContain(page)
      expect(existsSync(join(site, page)), page).toBe(true)
    }
    expect(wanted.filter((p) => p.startsWith('proposals/'))).toHaveLength(6)
  })

  it('a page the world calls for that is not built is a finding that names the world file (planted)', () => {
    const w = world()
    const site = join(temp('v5-site'), 'site')
    checkV5Pages(w, site, { fixture: 'v5-day-20', now: NOW })
    rmSync(join(site, 'quest/ways/index.html'))
    const found = v5PageFindings(w, site, 'v5-day-20')
    expect(found.find((f) => f.id === 'page.v5-page-missing')).toMatchObject({ fingerprint: 'page.v5-page-missing|v5-day-20|quest/ways/index.html', where: 'quest/ways.json', severity: 'major', fixture: 'v5-day-20' })
    // The pages that link to the map now have a dead link, each named.
    expect(found.filter((f) => f.id === 'page.v5-dead-link').every((f) => f.what.includes('quest/ways'))).toBe(true)
    expect(found.some((f) => f.id === 'page.v5-dead-link')).toBe(true)
  })

  it('a dead link, an old front page and a build that throws are findings (planted)', () => {
    const w = world()
    const site = join(temp('v5-site'), 'site')
    checkV5Pages(w, site, { fixture: 'v5-day-20', now: NOW })
    const front = readFileSync(join(site, 'index.html'), 'utf8')
    writeFileSync(join(site, 'index.html'), `${front.replaceAll('v5.css', 'old.css')}<a href="nowhere/">x</a>`)
    const ids = v5PageFindings(w, site, 'v5-day-20').map((f) => f.fingerprint)
    expect(ids).toContain('page.v5-front-not-v5|v5-day-20|index.html')
    expect(ids).toContain('page.v5-dead-link|v5-day-20|index.html|nowhere')
    expect(ids).toContain('page.v5-dead-link|v5-day-20|index.html|old.css')
    // A world nobody lives in does not build: one blocker, not a crash of the check.
    rmSync(join(w, 'forkling.json'))
    expect(checkV5Pages(w, join(temp('v5-site'), 'site'), { fixture: 'v5-day-20', now: NOW })).toMatchObject([{ id: 'page.v5-site-builds', severity: 'blocker' }])
  })

  it('reads a page\'s links from where the page is, and leaves out other sites, anchors and the 3D world', () => {
    const html = '<link href="../v5.css"><a href="./">a</a><a href="../proposals/tiny-prints/#top">b</a><a href="https://example.org/x">c</a><a href="#here">d</a><a href="../world/?at=home">e</a><script src="../front5.js?v=2"></script><a href="mailto:a@example.org">f</a><!-- <a href="gone/">g</a> -->'
    expect(siteLinks('quest/index.html', html).sort()).toEqual(['front5.js', 'proposals/tiny-prints', 'quest', 'v5.css'])
  })
})
