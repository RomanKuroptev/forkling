import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PROPOSAL_LIMITS, ProposalCheck, type ProposalReview } from '@forkling/schema'
import { CONTRADICTED_LINE, DRAFT_CHECK_LINE, LEFT_OUT_LINE, LEFT_OUT_LINE_RETURN, NO_CHECK_LINE, NO_REVIEW_LINE } from '../src/proposals.ts'
import { copyOfSample, page, put, readJsonFile, renderAt, windowOf } from './v5-helpers.ts'

/**
 * Lane D, slice 2: `/proposals/` and `/proposals/<id>/`, with Roman's change 7 of 14 December 2026: what the second reader says a
 * proposal leaves out is on its page, with the weight of the FOUND marks, and so are a contradicted statement and why it was sent back.
 */

/** A check file in the engine's own shape: a schema change breaks this, not only the page. */
function checkWith(world: string, id: string, review: Partial<ProposalReview>): void {
  const old = ProposalCheck.parse(readJsonFile(world, `proposals/${id}.check.json`))
  put(world, `proposals/${id}.check.json`, ProposalCheck.parse({ ...old, review: { ...old.review!, ...review } }))
}

describe('a proposal page', () => {
  const out = renderAt(copyOfSample('day-20'), 'day-20')
  const html = page(out, 'proposals/pocket-jam-entry/index.html')
  it('shows the proposal in Merge’s words, its stamp, its day and its trial', () => {
    const p = windowOf(html, 'proposal')
    expect(html).toContain('<h1 class="headline q-headline">Enter the Pocket Jam with one small toy</h1>')
    expect(p).toContain('<span class="stamp s-trial">ON TRIAL</span>')
    expect(p).toContain('Written 11 Dec, day 2. Checked once.')
    expect(p).toContain('<span>Trial</span><span>day 17 of 30</span>')
    expect(p).toContain('<h3>What I want to try and why</h3><p>I want to enter one small jam')
    expect(p).toContain('<h3>How we will know</h3><p>Plays on the jam page after 30 days')
  })
  it('each fact has code’s mark, its quote with the page, and the second reader’s answer as a quote', () => {
    const f = windowOf(html, 'facts')
    expect(f.match(/<span class="mark ok">FOUND<\/span>/g)).toHaveLength(2)
    expect(f).toContain('<strong>Main claim:</strong> The jam welcomes AI-assisted entries if they say so.')
    expect(f).toContain('“AI-assisted entries are welcome if you say so on the page.” <a href="https://jam.example.org/rules" rel="noopener noreferrer">jam.example.org/rules</a>')
    expect(f).toContain('The second reader says: <strong>yes</strong>.</p><blockquote class="q-sr"><span class="q-srwho">second reader:</span> The page says this in its own words.</blockquote>')
  })
  it('with nothing left out there is no second reader window', () => {
    expect(html).not.toContain('id="second-reader"')
    expect(html).not.toContain(LEFT_OUT_LINE_RETURN)
  })
  it('is on the stylesheet of the v5 pages, in the list, and in the menu', () => {
    expect(html).toContain('<link rel="stylesheet" href="../../v5.css">')
    const index = page(out, 'proposals/index.html')
    expect(index.match(/<li><span class="stamp/g)).toHaveLength(5)
    expect(index).toContain('<a href="pocket-jam-entry/">Enter the Pocket Jam with one small toy</a>')
    expect(index).toContain('<a href="../proposals/" aria-current="page">Proposals</a>')
  })
})

describe('change 7: what the second reader says it leaves out', () => {
  const omissions = ['The shop takes a card fee from every sale.', 'The seller must prove who they are before the first payout. <img src=x onerror=alert(1)> @someone https://evil.example.org #12']
  it('a passed proposal: code’s line, each thing as the second reader’s quoted words, with a mark like FOUND', () => {
    const world = copyOfSample('day-20')
    checkWith(world, 'tiny-prints', { omissions, verdict: 'send' })
    const html = page(renderAt(world, 'day-20'), 'proposals/tiny-prints/index.html')
    const s = windowOf(html, 'second-reader')
    expect(s).toContain(`<p>${LEFT_OUT_LINE}</p>`)
    expect(s.match(/<span class="mark out">LEFT OUT<\/span>/g)).toHaveLength(2)
    expect(s).toContain('<li class="q-fact"><span class="mark out">LEFT OUT</span><blockquote class="q-sr"><span class="q-srwho">second reader:</span> The shop takes a card fee from every sale.</blockquote></li>')
    // Its words are data: escaped, and never a link, a picture or a mention.
    expect(s).toContain('&lt;img src=x onerror=alert(1)&gt; @someone https://evil.example.org #12')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('href="https://evil.example.org')
    expect(s).toContain('It is not Merge, and its words are shown as it wrote them.')
    // The second reader window stands before the facts.
    expect(html.indexOf('id="second-reader"')).toBeLessThan(html.indexOf('id="facts"'))
    expect(html.indexOf('id="second-reader"')).toBeGreaterThan(html.indexOf('id="proposal"'))
  })
  it('the mark has the same box as FOUND in the stylesheet', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const css = page(out, 'v5.css')
    expect(css).toMatch(/\.mark \{[^}]*font: 11px\/1\.3 var\(--pixel\)[^}]*border: 2px solid var\(--ink\)/)
    expect(css).toContain('.mark.out {')
    expect(css).toContain('.mark.ok {')
  })
  it('a proposal that was sent back: the other line, what a page contradicts, and why it came back', () => {
    const world = copyOfSample('day-20')
    checkWith(world, 'pattern-mugs', { omissions: [omissions[0]!], contradicted: ['“Returns and postage that Roman pays” <b>but the page says the buyer pays</b>'], verdict: 'return' })
    const html = page(renderAt(world, 'day-20'), 'proposals/pattern-mugs/index.html')
    const s = windowOf(html, 'second-reader')
    expect(s).toContain(`<p>${LEFT_OUT_LINE_RETURN}</p>`)
    expect(s).not.toContain(LEFT_OUT_LINE)
    expect(s).toContain(`<p>${CONTRADICTED_LINE}</p>`)
    expect(s).toContain('<span class="mark bad">CONTRADICTED</span><blockquote class="q-sr"><span class="q-srwho">second reader:</span> “Returns and postage that Roman pays” &lt;b&gt;but the page says the buyer pays&lt;/b&gt;</blockquote>')
    expect(s).toContain('<p>Why it was sent back, 28 Dec, day 19:</p>')
    expect(s).toContain('<span class="mark bad">SENT BACK</span><blockquote class="q-data">the second reader: the page does not say who pays postage</blockquote>')
    expect(windowOf(html, 'proposal')).toContain('<span class="stamp s-back">SENT BACK</span>')
  })
  it('the sample’s returned proposal already says why, with no omissions on file', () => {
    const html = page(renderAt(copyOfSample('day-20'), 'day-20'), 'proposals/pattern-mugs/index.html')
    expect(windowOf(html, 'second-reader')).toContain('the second reader: the page does not say who pays postage')
    expect(windowOf(html, 'happened')).toContain('sent back to Merge<blockquote class="q-data">the second reader: the page does not say who pays postage</blockquote>')
  })
  it('says the same two lines the owner reads on the issue', () => {
    const queue = readFileSync(fileURLToPath(new URL('../../mind/src/proposals/queue.ts', import.meta.url)), 'utf8')
    expect(queue).toContain(`export const LEFT_OUT_LINE = '${LEFT_OUT_LINE}'`)
    expect(queue).toContain(`export const LEFT_OUT_LINE_RETURN = '${LEFT_OUT_LINE_RETURN}'`)
  })
  it('takes as many as the schema allows', () => {
    const world = copyOfSample('day-20')
    checkWith(world, 'tiny-prints', { omissions: Array.from({ length: PROPOSAL_LIMITS.omissions }, (_, n) => `Thing number ${n + 1} is left out.`) })
    expect(page(renderAt(world, 'day-20'), 'proposals/tiny-prints/index.html').match(/LEFT OUT<\/span>/g)).toHaveLength(PROPOSAL_LIMITS.omissions)
  })
})

describe('what is never shown (decided 10.9)', () => {
  it('the owner’s comments and the second reader’s remark about his part', () => {
    const world = copyOfSample('day-20')
    checkWith(world, 'tiny-prints', { romanPartMissing: 'He must register for sales tax first.' })
    put(world, 'proposals/tiny-prints.md', readFileSync(join(world, 'proposals/tiny-prints.md'), 'utf8').replace('\nhistory: ', '\ncomments: [{"id":77,"at":"2026-12-16T10:00:00+01:00","text":"A private remark of the owner."}]\nhistory: '))
    const out = renderAt(world, 'day-20')
    const html = page(out, 'proposals/tiny-prints/index.html')
    expect(html).toContain('Sell tiny printable puzzles')
    expect(html).not.toContain('sales tax')
    expect(html).not.toContain('private remark')
    expect(page(out, 'index.html')).not.toContain('private remark')
  })
})

describe('a proposal page says what is not known', () => {
  it('no check on file', () => {
    const world = copyOfSample('day-20')
    rmSync(join(world, 'proposals/tiny-prints.check.json'))
    const f = windowOf(page(renderAt(world, 'day-20'), 'proposals/tiny-prints/index.html'), 'facts')
    expect(f).toContain(NO_CHECK_LINE)
    expect(f).toContain('<span class="mark none">NOT CHECKED</span>')
    expect(f).not.toContain('FOUND</span>')
  })
  it('a check that stopped before the second reader', () => {
    const world = copyOfSample('day-20')
    put(world, 'proposals/tiny-prints.check.json', ProposalCheck.parse({ ...readJsonFile(world, 'proposals/tiny-prints.check.json'), review: null }))
    const f = windowOf(page(renderAt(world, 'day-20'), 'proposals/tiny-prints/index.html'), 'facts')
    expect(f).toContain(NO_REVIEW_LINE)
    expect(f).toContain('<span class="mark ok">FOUND</span>')
    expect(f).not.toContain('The second reader says')
  })
  it('a quote that was not found, and a page that could not be read', () => {
    const world = copyOfSample('day-20')
    const old = ProposalCheck.parse(readJsonFile(world, 'proposals/pocket-jam-entry.check.json'))
    put(world, 'proposals/pocket-jam-entry.check.json', ProposalCheck.parse({ ...old, facts: [{ ...old.facts[0]!, found: false }, { ...old.facts[1]!, found: false, readError: 'could not read: 403 <b>' }] }))
    const f = windowOf(page(renderAt(world, 'day-20'), 'proposals/pocket-jam-entry/index.html'), 'facts')
    expect(f).toContain('<span class="mark bad">NOT FOUND</span>')
    expect(f).toContain('These words were not found on the page.')
    expect(f).toContain('<span class="mark bad">NOT READ</span>')
    expect(f).toContain('The page could not be read: could not read: 403 &lt;b&gt;')
  })
  it('a mark is never borrowed from a check of another page', () => {
    const world = copyOfSample('day-20')
    const old = ProposalCheck.parse(readJsonFile(world, 'proposals/tiny-prints.check.json'))
    put(world, 'proposals/tiny-prints.check.json', ProposalCheck.parse({ ...old, facts: [{ ...old.facts[0]!, url: 'https://other.example.org/page' }] }))
    const f = windowOf(page(renderAt(world, 'day-20'), 'proposals/tiny-prints/index.html'), 'facts')
    expect(f).toContain('NOT CHECKED')
    expect(f).not.toContain('FOUND</span>')
    expect(f).not.toContain('The second reader says')
  })
  it('a proposal Merge is still changing says its marks may be of an earlier wording', () => {
    const world = copyOfSample('day-20')
    put(world, 'proposals/pattern-mugs.md', readFileSync(join(world, 'proposals/pattern-mugs.md'), 'utf8').replace('state: "returned"', 'state: "draft"'))
    const html = page(renderAt(world, 'day-20'), 'proposals/pattern-mugs/index.html')
    expect(windowOf(html, 'facts')).toContain(DRAFT_CHECK_LINE)
    expect(windowOf(html, 'proposal')).toContain('<span class="stamp s-draft">DRAFT</span>')
  })
  it('a proposal file that does not read is not shown and is counted as not read', () => {
    const world = copyOfSample('day-20')
    put(world, 'proposals/broken-one.md', '---\nid: "broken-one"\ntitle: 12\n---\n')
    const out = renderAt(world, 'day-20')
    expect(existsSync(join(out, 'proposals/broken-one/index.html'))).toBe(false)
    expect(page(out, 'proposals/index.html')).toContain('One proposal file does not read and is not shown.')
    expect(page(out, 'index.html')).toContain('All 5 proposals')
  })
  it('a world with no proposals has no proposals pages and no menu entry', () => {
    const out = renderAt(copyOfSample('day-1'), 'day-1')
    expect(existsSync(join(out, 'proposals/index.html'))).toBe(false)
    expect(page(out, 'index.html')).not.toContain('>Proposals</a>')
  })
})

describe('the owner’s name on a proposal page', () => {
  it('comes from the one setting', () => {
    const world = copyOfSample('day-7')
    put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), ownerName: 'Anna' })
    const out = renderAt(world, 'day-7')
    expect(windowOf(page(out, 'proposals/tiny-prints/index.html'), 'proposal')).toContain('WAITING FOR ANNA')
    expect(page(out, 'proposals/index.html')).toContain('and then Anna says yes, no or later.')
  })
})
