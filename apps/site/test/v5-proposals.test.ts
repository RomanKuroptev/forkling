import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PROPOSAL_LIMITS, ProposalCheck, type ProposalReview } from '@forkling/schema'
import { CONTRADICTED_LINE, DRAFT_CHECK_LINE, keptPrivateLine, LEFT_OUT_LINE, LEFT_OUT_LINE_RETURN, leftOutHiddenLine, NO_CHECK_LINE, NO_REVIEW_LINE, omissionIsPrivate, OMISSIONS_PUBLIC, proposalBody, reasonAdds } from '../src/proposals.ts'
import { loadQuest } from '../src/quest-data.ts'
import { breakable } from '../src/page5.ts'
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
    expect(f).toContain('“AI-assisted entries are welcome if you say so on the page.”&nbsp;<a href="https://jam.example.org/rules" rel="noopener noreferrer">jam<wbr>.example<wbr>.org<wbr>/rules</a>')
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
    expect(index).toContain('<a href="../proposals/" aria-current="page"><span class="m5-ic m5-props" aria-hidden="true"></span><span>Proposals</span></a>')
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
    // The reason stands once in "what happened" and once in the second reader's window, and nowhere else on the page.
    const reason = 'the page does not say who pays postage'
    expect(windowOf(html, 'happened').split(reason)).toHaveLength(2)
    expect(windowOf(html, 'second-reader').split(reason)).toHaveLength(2)
    expect(html.split(reason)).toHaveLength(3)
  })
  it('what happened: an event’s box is drawn only when its reason says more than its line', () => {
    expect(reasonAdds('checked, sent to Roman', 'checked, and sent to Roman')).toBe(false)
    expect(reasonAdds('Roman said yes', 'Roman said yes, and the trial started')).toBe(false)
    expect(reasonAdds('Roman said yes: the trial starts', 'Roman said yes, and the trial started')).toBe(true)
    expect(reasonAdds('Roman said no', 'Roman said no')).toBe(false)
    expect(reasonAdds('written', 'written')).toBe(false)
    expect(reasonAdds('', 'checked')).toBe(false)
    expect(reasonAdds('no answer in 7 days', 'put off until later')).toBe(true)
    expect(reasonAdds('the main quote was not on the page', 'sent back to Merge')).toBe(true)
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    // A trial: two events, each said once, with no box.
    const trial = windowOf(page(out, 'proposals/pocket-jam-entry/index.html'), 'happened')
    expect(trial).toContain('<li><span class="quiet">11 Dec, day 2</span> checked, and sent to Roman</li><li><span class="quiet">13 Dec, day 4</span> Roman said yes, and the trial started</li>')
    expect(trial).not.toContain('<blockquote')
    // A reason that says why keeps its box.
    expect(windowOf(page(out, 'proposals/puzzle-letter/index.html'), 'happened')).toContain('put off until later<blockquote class="q-data">no answer in 7 days</blockquote>')
    expect(windowOf(page(out, 'proposals/ads-on-my-site/index.html'), 'happened')).toContain('Roman said no</li>')
  })
  it('a draft that was written again says "revised", once', () => {
    const world = copyOfSample('day-20')
    const file = join(world, 'proposals/pattern-mugs.md')
    put(world, 'proposals/pattern-mugs.md', readFileSync(file, 'utf8').replace('history: [', 'history: [{"at":"2026-12-28T10:00:00+01:00","state":"draft","reason":"written"},{"at":"2026-12-28T12:00:00+01:00","state":"draft","reason":"revised"},'))
    const h = windowOf(page(renderAt(world, 'day-20'), 'proposals/pattern-mugs/index.html'), 'happened')
    expect(h).toContain('</span> written</li><li><span class="quiet">28 Dec, day 19</span> revised</li>')
  })
  it('the facts: a source’s link stands after its quote, in the quote’s own line', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const f = windowOf(page(out, 'proposals/pocket-jam-entry/index.html'), 'facts')
    expect(f.match(/<p class="q-quote">“[^<]+”&nbsp;<a href="https:\/\/jam\.example\.org\/rules" rel="noopener noreferrer">jam<wbr>\.example<wbr>\.org<wbr>\/rules<\/a><\/p>/g)).toHaveLength(2)
    // The address may break before a dot or a slash, so it starts on the quote's line; what is in it is still escaped.
    expect(breakable('a.b/c<d>')).toBe('a<wbr>.b<wbr>/c&lt;d&gt;')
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

describe('the one switch for what a proposal leaves out, and the lines that are held back either way', () => {
  const OPEN = ['The shop takes a card fee from every sale.', 'Payouts are sent once a month.']
  const PRIVATE = [
    'Roman would have to show his passport to the shop.',
    'Sales tax must be registered first.',
    'The shop asks for an identity document.',
    'A bank account number is needed for payouts.',
    'It is ROMAN who signs the form.',
    'The seller owes taxes on every sale.',
  ]
  /** The proposal's page as the site would write it, with the switch as given (left out: as the code has it). */
  function body(omissions: string[], o: { show?: boolean; owner?: string; verdict?: 'send' | 'return' } = {}): string {
    const world = copyOfSample('day-20')
    checkWith(world, 'tiny-prints', { omissions, verdict: o.verdict ?? 'send' })
    const quest = loadQuest({ world, forkling: { dayOne: '2026-12-10', timezone: 'Europe/Stockholm' }, goals: {}, projects: [], nowMs: Date.parse('2026-12-29T14:00:00+01:00') })
    const p = quest.proposals.find((x) => x.proposal.id === 'tiny-prints')!
    return windowOf(proposalBody(p, { summary: quest.summary, name: 'Merge', owner: o.owner ?? 'Roman', timezone: 'Europe/Stockholm', dayOne: '2026-12-10', ...(o.show === undefined ? {} : { showOmissions: o.show }) }), 'second-reader')
  }

  it('the switch stands at shown until Roman answers', () => {
    expect(OMISSIONS_PUBLIC).toBe(true)
    expect(body(OPEN)).toBe(body(OPEN, { show: true }))
  })
  it('shown: a line that names the owner, or speaks of tax, a passport, an identity document or a bank account number, is counted and not shown', () => {
    for (const line of PRIVATE) expect(omissionIsPrivate(line, 'Roman'), line).toBe(true)
    for (const line of OPEN) expect(omissionIsPrivate(line, 'Roman'), line).toBe(false)
    // A check holds at most six things: two that may be shown, and four of the kinds that may not.
    const s = body([OPEN[0]!, ...PRIVATE.slice(0, 4), OPEN[1]!], { show: true })
    expect(s.match(/<span class="mark out">LEFT OUT<\/span>/g)).toHaveLength(2)
    for (const line of OPEN) expect(s).toContain(line)
    for (const word of ['passport', 'tax', 'identity', 'bank account', 'Roman']) expect(s.includes(word), word).toBe(false)
    expect(s).toContain(`<p>${LEFT_OUT_LINE}</p>`)
    expect(s).toContain('<li class="q-fact q-held"><span class="mark none">LEFT OUT</span><p class="quiet">and 4 more, kept private</p></li>')
  })
  it('shown: one held back beside one shown says "and 1 more, kept private"', () => {
    expect(body([OPEN[0]!, PRIVATE[1]!], { show: true })).toContain('<p class="quiet">and 1 more, kept private</p>')
    expect(keptPrivateLine(1, 1)).toBe('and 1 more, kept private')
  })
  it('shown: when every line is held back the page still says how many there are, and none of their words', () => {
    const s = body([PRIVATE[0]!, PRIVATE[3]!], { show: true })
    expect(s).toContain(`<p>${LEFT_OUT_LINE}</p>`)
    expect(s).toContain('<p class="quiet">2 things, kept private</p>')
    expect(s).not.toContain('mark out')
    expect(s).not.toContain('passport')
    expect(keptPrivateLine(1, 0)).toBe('one thing, kept private')
  })
  it('the owner’s name is the one of the setting, as a whole word', () => {
    expect(body(['Anna must sign once.', 'Romans built roads.'], { show: true, owner: 'Anna' })).toContain('and 1 more, kept private')
    expect(omissionIsPrivate('Annabel must sign.', 'Anna')).toBe(false)
    expect(omissionIsPrivate('It is anna’s account.', 'Anna')).toBe(true)
    expect(omissionIsPrivate('A romantic shop.', 'Roman')).toBe(false)
    expect(omissionIsPrivate('Syntax errors are likely.', 'Roman')).toBe(false)
    expect(omissionIsPrivate('It may be taxable.', 'Roman')).toBe(true)
    expect(omissionIsPrivate('Needs a bank  account\nnumber.', 'Roman')).toBe(true)
    expect(omissionIsPrivate('Payouts go to a bank account, once a month.', 'Roman')).toBe(false)
  })
  it('hidden: only how many, in code’s words, and not one word of the second reader’s', () => {
    const s = body([...OPEN, PRIVATE[0]!], { show: false })
    expect(s).toContain(`<p>${leftOutHiddenLine(3, true)}</p>`)
    expect(leftOutHiddenLine(3, true)).toBe('The second reader passed this, and says it leaves out 3 things. What they are is not shown here.')
    expect(leftOutHiddenLine(1, false)).toBe('The second reader says it leaves out one thing. What it is is not shown here.')
    expect(s).not.toContain('LEFT OUT')
    expect(s).not.toContain('kept private')
    for (const line of OPEN) expect(s).not.toContain(line)
    expect(s).not.toContain('passport')
    expect(body(OPEN, { show: false, verdict: 'return' })).toContain(leftOutHiddenLine(2, false))
  })
  it('hidden or shown: with nothing left out the page says nothing about it', () => {
    for (const show of [true, false]) {
      const s = body([], { show })
      expect(s).not.toContain('leaves out')
    }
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
