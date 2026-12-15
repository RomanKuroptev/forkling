import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SAMPLE_WORLDS } from '../../../test/fixtures/v5/samples.ts'
import { renderSite } from '../src/render.ts'
import { copyOfSample, filesUnder, page, put, readJsonFile, renderAt } from './v5-helpers.ts'

/**
 * Two rails of the v5 site. (1) Everything new is off unless `mind/config.json` has `v5.on`: without it not one byte of the site depends
 * on a v5 file. (2) The owner is named by first name only, from one setting: no surname and no account name anywhere on a rendered site,
 * beyond the address GitHub Pages itself gives the site.
 */

const V5_FILES = ['v5.css', 'front5.js', 'quest.json']

describe('v5 off: the site is the v4 site', () => {
  it.each([
    ['the switch is off', { v5: { on: false } }],
    ['the config says nothing', {}],
    ['there is no config', null],
    ['the config does not read', '{ "v5": { "on": "yes" } }'],
  ])('%s: no v5 page, file or word, and the v4 front page', (_, config) => {
    const world = copyOfSample('day-20')
    if (config === null) rmSync(join(world, 'mind/config.json'))
    else put(world, 'mind/config.json', config)
    const out = renderAt(world, 'day-20')
    const files = filesUnder(out)
    for (const f of V5_FILES) expect(files).not.toContain(f)
    expect(files.filter((f) => /^(proposals|quest|fieldnotes|past)\//.test(f))).toEqual([])
    const html = page(out, 'index.html')
    expect(html).toContain('today.txt')
    expect(html).toContain('<script src="front.js" defer></script>')
    expect(html).not.toContain('v5.css')
    expect(html).not.toContain('rent.exe')
    expect(html).not.toContain('Proposals')
  })

  it('with v5 off the v5 files of a world change nothing: byte for byte the site of the same world without them', () => {
    const withFiles = copyOfSample('day-20')
    put(withFiles, 'mind/config.json', {})
    const without = copyOfSample('day-20')
    put(without, 'mind/config.json', {})
    for (const rel of ['proposals', 'quest', 'fieldnotes', 'acts', 'outbox', 'brain/credits.json', 'mind/hints.json', 'mind/powers.json', 'mind/audience.json']) rmSync(join(without, rel), { recursive: true, force: true })
    // `dayOne` and `tipUrl` are v5's fields of forkling.json: with the switch off the site reads neither. (`ownerName` is read in any
    // world, because it is the owner's own setting and no world has it until he sets it; the last test of this file covers it.)
    const { dayOne: _d, tipUrl: _t, ...plain } = readJsonFile(without, 'forkling.json')
    put(without, 'forkling.json', plain)
    const a = renderAt(withFiles, 'day-20')
    const b = renderAt(without, 'day-20')
    expect(filesUnder(a)).toEqual(filesUnder(b))
    for (const f of filesUnder(a)) expect(readFileSync(join(a, f)).equals(readFileSync(join(b, f))), f).toBe(true)
  })

  it('a v4 world (the Merge template) has no v5 file and the v4 front page', () => {
    const out = mkdtempSync(join(tmpdir(), 'v4-out-'))
    renderSite(fileURLToPath(new URL('../../../templates/merge', import.meta.url)), out, { now: new Date('2026-11-20T10:00:00Z'), gitLog: () => '', viewer: false })
    const files = filesUnder(out)
    for (const f of V5_FILES) expect(files).not.toContain(f)
    expect(page(out, 'index.html')).not.toContain('v5.css')
    expect(page(out, 'style.css')).not.toContain('.q-')
  })
})

describe('the owner is a first name, from one setting', () => {
  const TEXT = /\.(html|json|xml|js|css|svg|txt)$/
  // A made-up account, as GitHub Pages would name the site, and a history with the owner's full name and address in it.
  const BASE = 'https://romantestsurname.github.io/merge/'
  const LOG = ['@@2026-12-20T10:00:00+01:00', 'A\tjournal/2026-12-19.md', 'Author: Roman Testsurname <roman.testsurname@example.org>', '@@2026-12-19T10:00:00+01:00', 'M\tplaces/home.json'].join('\n')

  it.each(SAMPLE_WORLDS)('%s: no surname and nothing of the account name beyond the site’s own address', (name) => {
    const out = renderAt(copyOfSample(name), name, { baseUrl: BASE, gitLog: () => LOG, mindUrl: 'https://merge-mind.example.org', turnstileSiteKey: '1x00000000000000000000AA' })
    const texts = filesUnder(out).filter((f) => TEXT.test(f))
    expect(texts.length).toBeGreaterThan(20)
    for (const f of texts) {
      const text = page(out, f)
      // The account name may stand only inside the site's own address.
      const rest = text.replaceAll('romantestsurname.github.io', '')
      expect(/testsurname/i.test(rest), f).toBe(false)
      expect(/kuroptev/i.test(text), f).toBe(false)
      expect(/Roman\s+[A-Z][a-z]+ev\b/.test(text), f).toBe(false)
    }
  })

  it('a v4 world too', () => {
    const world = mkdtempSync(join(tmpdir(), 'v4-world-'))
    cpSync(fileURLToPath(new URL('../../../templates/merge', import.meta.url)), world, { recursive: true })
    const out = mkdtempSync(join(tmpdir(), 'v4-out-'))
    renderSite(world, out, { now: new Date('2026-11-20T10:00:00Z'), gitLog: () => LOG, viewer: false, baseUrl: BASE })
    for (const f of filesUnder(out).filter((x) => TEXT.test(x))) {
      const text = page(out, f)
      expect(/testsurname/i.test(text.replaceAll('romantestsurname.github.io', '')), f).toBe(false)
      expect(/kuroptev/i.test(text), f).toBe(false)
    }
  })

  it('every line of code’s that names the owner follows the setting, on the v4 pages too', () => {
    const world = copyOfSample('day-20')
    put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), ownerName: 'Anna' })
    put(world, 'mind/tools.json', { tools: [{ id: 'look', name: 'Looking at pictures', what: 'It can look at a picture.', class: 'read', since: '2026-12-01', gift: true }] })
    put(world, 'journal/2026-12-28.md', '# Day 19\n\n*2026-12-28*\n\nDay 19. Nothing about anyone.\n')
    put(world, 'mind/hints.json', [])
    put(world, 'mind/goals.json', {})
    const out = renderAt(world, 'day-20')
    expect(page(out, 'requests/index.html')).toContain('The things Anna has given Merge, in plain words. Only Anna adds to this list.')
    // What is left that says "Roman" is Merge's own writing (proposals, measures), shown as written; none of it is on these pages.
    for (const f of ['requests/index.html', 'proposals/index.html', 'notes/index.html', 'under-the-hood/index.html', 'journal/index.html']) expect(page(out, f), f).not.toContain('Roman')
  })
})
