import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProposalState, withPolicy } from '@forkling/schema'
import { caption5 } from '../src/caption5.ts'
import { FRAME_SCRIPT_V5 } from '../src/frame5.ts'
import { PAST_ABOUT } from '../src/past.ts'
import { stamp } from '../src/stamps.ts'
import { copyOfSample, filesUnder, page, put, readJsonFile, renderAt } from './v5-helpers.ts'

/**
 * Lane D, slice 8: past lives as one page, the workshop with the projects in it, and the phone repairs of the 25 November review
 * (decided 10.7, 10.10 and 10.12): a caption ends at a sentence, a toy's frame is scaled to the screen, a project is one tile, and
 * there are eleven stamps.
 */

// A real 1 by 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')

describe('eleven stamps for thirteen states (decided 10.10)', () => {
  it('every state has a stamp, and there are eleven different ones', () => {
    const all = ProposalState.options.map((s) => stamp(s, 'Roman'))
    expect(all).toHaveLength(13)
    expect(new Set(all).size).toBe(11)
    expect(stamp('waiting', 'Roman')).toBe('<span class="stamp s-wait">WAITING FOR ROMAN</span>')
  })
})

describe('a caption ends at a sentence (decided 10.12)', () => {
  it('a caption that fits is shown whole', () => {
    expect(caption5('Three levels and a score.', 140)).toBe('<span class="q-cap">Three levels and a score.</span>')
  })
  it('a longer one is cut at the last sentence end that fits, never in the middle of a sentence', () => {
    const text = 'A dot that follows your thumb and leaves a trail. It fades after three seconds, which took me four tries to get right. Then I added a score that counts down from sixty.'
    expect(caption5(text, 140)).toBe('<span class="q-cap">A dot that follows your thumb and leaves a trail. It fades after three seconds, which took me four tries to get right.</span>')
  })
  it('with no sentence end that fits, it is whole, in a box that opens on a tap', () => {
    const text = 'A dot that follows your thumb and leaves a trail that fades after three seconds and then comes back as a ring around the place where you first touched the glass, counting down'
    const html = caption5(text, 140)
    expect(html.startsWith('<details class="q-cap"><summary>A dot that follows your thumb')).toBe(true)
    expect(html).toContain(`…</summary>${text}</details>`)
    expect(html).not.toMatch(/<summary>[^<]{141,}/)
  })
  it('is escaped', () => {
    expect(caption5('A <b>bold</b> toy.', 140)).toBe('<span class="q-cap">A &lt;b&gt;bold&lt;/b&gt; toy.</span>')
    expect(caption5(`${'word <i>x</i> '.repeat(20)}end`, 140)).not.toContain('<i>')
  })
})

describe('the workshop of a v5 world: the projects are in it, one tile each', () => {
  const world = () => {
    const w = copyOfSample('day-20')
    // Two pictures of one project: the workshop and the gallery show the project once, with its newest picture.
    const file = 'projects/pocket-toy/project.json'
    const project = readJsonFile(w, file) as { sessions: Record<string, unknown>[] }
    put(w, file, { ...project, sessions: project.sessions.map((s, n) => ({ ...s, shot: `shots/${n}.png` })) })
    for (const n of [0, 1]) put(w, `projects/pocket-toy/shots/${n}.png`, PNG as unknown as string)
    return w
  }
  it('/workshop/ lists every project once, with its newest picture, its state and its latest caption', () => {
    const html = page(renderAt(world(), 'day-20'), 'workshop/index.html')
    expect(html).toContain('<h2>Projects</h2>')
    expect(html.match(/<li class="gt q-ptile">/g)).toHaveLength(3)
    expect(html).toContain(`<li class="gt q-ptile"><a href="../projects/pocket-toy/"><span class="pic" role="img" aria-label="Pocket toy" style="background-image:url('../projects/pocket-toy/shots/1.png')"></span><span class="tmeta">building, 2 sessions</span><span class="gname">Pocket toy</span></a><span class="q-cap">Three levels and a score that counts down.</span></li>`)
    // A project with no picture yet has a plain screen, and one with no session says so.
    expect(html).toContain('<a href="../projects/tide-atlas/"><span class="pic" role="img" aria-label="Tide atlas"></span><span class="tmeta">building, 1 session</span>')
    expect(html).toContain('<a href="../gallery/">Every picture</a>')
  })
  it('the gallery has one tile for a project, not one for each of its pictures', () => {
    const html = page(renderAt(world(), 'day-20'), 'gallery/index.html')
    expect(html.match(/<li class="gt" data-k="build">/g)).toHaveLength(1)
    expect(html).toContain("projects/pocket-toy/shots/1.png')")
    expect(html).not.toContain("projects/pocket-toy/shots/0.png')")
  })
  it('a world with no project has no projects part', () => {
    expect(page(renderAt(copyOfSample('day-1'), 'day-1'), 'workshop/index.html')).not.toContain('<h2>Projects</h2>')
  })
  it('with v5 off the workshop and the gallery are the v4 ones: every picture is a tile', () => {
    const w = world()
    put(w, 'mind/config.json', {})
    const out = renderAt(w, 'day-20')
    expect(page(out, 'workshop/index.html')).not.toContain('q-ptile')
    expect(page(out, 'gallery/index.html').match(/<li class="gt" data-k="build">/g)).toHaveLength(2)
    expect(filesUnder(out)).not.toContain('frame5.js')
  })
})

describe('a toy’s frame is scaled to the screen (decided 10.12)', () => {
  it('a page that runs a toy loads frame5.js; a page without one does not', () => {
    const w = copyOfSample('day-20')
    const file = 'projects/pocket-toy/project.json'
    put(w, file, { ...readJsonFile(w, file), status: 'done', reason: 'It works.' })
    put(w, 'projects/pocket-toy/src/index.html', withPolicy(readFileSync(join(w, 'projects/pocket-toy/src/index.html'), 'utf8')))
    const out = renderAt(w, 'day-20')
    const toy = page(out, 'projects/pocket-toy/index.html')
    expect(toy).toContain('<div class="work-frame">')
    expect(toy).toContain('<script src="../../frame5.js" defer></script>')
    expect(page(out, 'projects/tide-atlas/index.html')).not.toContain('frame5.js')
    expect(page(out, 'index.html')).not.toContain('frame5.js')
    expect(page(out, 'frame5.js')).toBe(FRAME_SCRIPT_V5)
  })
  it('the script only sizes the frame: no network, no storage, nothing from the page’s words', () => {
    for (const word of ['fetch', 'XMLHttpRequest', 'localStorage', 'cookie', 'innerHTML', 'eval']) expect(FRAME_SCRIPT_V5).not.toContain(word)
    expect(FRAME_SCRIPT_V5).toContain('scale(')
  })
})

describe('past lives are one page', () => {
  const withLives = () => {
    const w = copyOfSample('day-20')
    put(w, 'archive/v1/journal/2026-11-02.md', '# An old day\n\nI watched the rock.\n')
    put(w, 'archive/v1/journal/2026-11-05.md', '# Another old day\n\nThe rock was still there.\n')
    put(w, 'archive/v2/journal/2026-12-01.md', '# A day of building\n\nI built a <b>lighthouse</b>.\n')
    put(w, 'archive/v2/self/page.md', 'Notes to myself from the second life.\n')
    put(w, 'archive/journal/2026-10-20.md', '# Before the world\n\nI was a pet then.\n')
    return w
  }
  it('/past/ lists each life that is kept, oldest last, with the days it ran and a link', () => {
    const out = renderAt(withLives(), 'day-20')
    const html = page(out, 'past/index.html')
    expect(html).toContain('<h1 class="headline q-headline">Past lives</h1>')
    expect(html).toContain(`<p class="quiet">${PAST_ABOUT('Merge')}</p>`)
    expect(html).toContain('<li><a href="../v2/">Merge v2</a> <span class="quiet">It ran on 1 Dec 2026. 1 logbook day.</span></li>')
    expect(html).toContain('<li><a href="../v1/">Merge v1</a> <span class="quiet">It ran from 2 Nov 2026 to 5 Nov 2026. 2 logbook days.</span></li>')
    expect(html).toContain('<li><a href="../archive/">Before the world</a> <span class="quiet">What it wrote before it started building a world. 1 entry.</span></li>')
    expect(html.indexOf('../v2/')).toBeLessThan(html.indexOf('../v1/'))
    expect(html.indexOf('../v1/')).toBeLessThan(html.indexOf('../archive/'))
  })
  it('the second life has its own pages, and says which life it is', () => {
    const out = renderAt(withLives(), 'day-20')
    const v2 = page(out, 'v2/index.html')
    expect(v2).toContain('<h1 class="headline q-headline">Merge v2</h1>')
    expect(v2).toContain('An old save file: Merge\'s second life, before it started again.')
    expect(v2).toContain('<a href="journal/2026-12-01.html">1 Dec 2026</a> A day of building')
    expect(page(out, 'v2/journal/2026-12-01.html')).not.toContain('<b>lighthouse</b>')
    expect(page(out, 'v1/index.html')).toContain('An old save file: Merge\'s first life, before it started again.')
  })
  it('Past lives in the menu opens it, and is the current entry on every page of a past life', () => {
    const out = renderAt(withLives(), 'day-20')
    expect(page(out, 'index.html')).toContain('<a href="past/"><span class="m5-ic m5-past" aria-hidden="true"></span><span>Past lives</span></a>')
    for (const f of ['past/index.html', 'v1/index.html', 'v2/index.html', 'v2/journal/2026-12-01.html', 'archive/index.html']) expect(page(out, f), f).toContain('<span class="m5-page">Past lives</span>')
  })
  it('one life: the page is still written, with that one', () => {
    const w = copyOfSample('day-20')
    put(w, 'archive/v1/journal/2026-11-02.md', '# An old day\n\nI watched the rock.\n')
    const html = page(renderAt(w, 'day-20'), 'past/index.html')
    expect(html.match(/<li>/g)).toHaveLength(1)
    expect(html).toContain('<a href="../v1/">Merge v1</a>')
  })
  it('no past life: no page and no menu entry', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    expect(existsSync(join(out, 'past/index.html'))).toBe(false)
    expect(page(out, 'index.html')).not.toContain('Past lives')
  })
  it('with v5 off there is no /past/ and no /v2/', () => {
    const w = withLives()
    put(w, 'mind/config.json', {})
    const files = filesUnder(renderAt(w, 'day-20'))
    expect(files.filter((f) => f.startsWith('past/') || f.startsWith('v2/'))).toEqual([])
    expect(files).toContain('v1/index.html')
  })
})
