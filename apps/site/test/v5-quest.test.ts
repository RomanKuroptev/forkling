import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BudgetLedger, Hints, Powers, Project, QuestSummary, WaysMap, withPolicy, type Credit } from '@forkling/schema'
import { SAMPLE_WORLDS, sampleNow } from '../../../test/fixtures/v5/samples.ts'
import { rentLine } from '../src/front5.ts'
import {
  BUDGET_MISSING_LINE,
  BUDGET_UNREADABLE_LINE,
  CREDITS_MISSING_LINE,
  CREDITS_UNREADABLE_LINE,
  HINTS_UNREADABLE_LINE,
  NO_TRIAL_LINE,
  noHintLine,
  noPowersLine,
  noProposalLine,
  noWaysLine,
  POWERS_UNKNOWN_LINE,
  TEST_ADAPTER_ID,
  isTestPower,
  WAYS_UNREADABLE_LINE,
} from '../src/quest.ts'
import { usd } from '../src/stamps.ts'
import { copyOfSample, filesUnder, page, put, readJsonFile, renderAt, windowOf } from './v5-helpers.ts'

/**
 * Lane D, slices 3, 4 and 5: `/quest/` (short: the rent, the trials, the proposals, the powers), `/quest/ways/`, `/quest/hints/` and
 * `/quest/ledger/`. Every number is `questSummary`'s or one a file holds; a file that is missing or does not read is said to be so.
 */

/** The rent window with its links taken out: the front page and the quest page stand at different depths. */
const unlinked = (html: string) => html.replace(/ href="[^"]*"/g, '')

describe('/quest/: the numbers are questSummary’s, and the rent window is the front page’s', () => {
  it.each(SAMPLE_WORLDS)('%s', (name) => {
    const out = renderAt(copyOfSample(name), name)
    const q = sampleNow(name).quest!
    expect(QuestSummary.parse(JSON.parse(page(out, 'quest.json')))).toEqual(q)
    const html = page(out, 'quest/index.html')
    const rent = windowOf(html, 'rent')
    expect(rent).toContain(`<span>DAY</span><b>${q.day}</b>`)
    expect(rent).toContain(`<strong>${usd(q.earnedUsd)}</strong> <span>of $23 earned this month</span>`)
    expect(rent).toContain(`<p class="q-rest">${rentLine(q, 23, 'Roman')}</p>`)
    // One component: but for the links and the gifts line, the two windows are the same text.
    const front = windowOf(page(out, 'index.html'), 'rent')
    expect(unlinked(rent).replace(/<p class="quiet">Gifts this month[^<]*<\/p>\n/, '')).toBe(unlinked(front))
    expect(html).toContain('<h1 class="headline q-headline">quest.exe</h1>')
    expect(html).toContain('<link rel="stylesheet" href="../v5.css">')
  })

  it('over the rent it says the same line as the front page', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    expect(windowOf(page(out, 'quest/index.html'), 'rent')).toContain('<p class="q-rest">Rent covered. $8 over, kept for more AI usage this month.</p>')
    expect(windowOf(page(out, 'quest/index.html'), 'rent')).toContain('<p class="quiet">Gifts this month, in total: $5. Gifts do not count toward the rent.</p>')
    expect(windowOf(page(out, 'index.html'), 'rent')).not.toContain('Gifts')
  })
})

describe('/quest/ on day 20', () => {
  const out = renderAt(copyOfSample('day-20'), 'day-20')
  const html = page(out, 'quest/index.html')
  it('the trials: the title, the stamp, day N of 30, the project and the measure', () => {
    const t = windowOf(html, 'trials')
    expect(t).toContain('<h2>trials (2 of 2)</h2>')
    expect(t.match(/<div class="q-trial">/g)).toHaveLength(2)
    expect(t).toContain('<p class="q-ttl"><a href="../proposals/pocket-jam-entry/">Enter the Pocket Jam with one small toy</a></p><span class="stamp s-trial">ON TRIAL</span>')
    expect(t).toContain('<div class="q-kv"><span>Day</span><span>17 of 30</span></div>')
    expect(t).toContain('<div class="q-kv"><span>Day</span><span>13 of 30</span></div>')
    expect(t).toContain('<div class="q-kv"><span>Project</span><span><a href="../projects/pocket-toy/">Pocket toy</a></span></div>')
    expect(t).toContain('<h3>How we will know</h3><p>Plays on the jam page after 30 days, as Roman reads them off the page.</p>')
  })
  it('a project that is still being built gets OPEN, never PLAY (decided 10.6)', () => {
    const t = windowOf(html, 'trials')
    expect(t).toContain('<a class="btn" href="../projects/pocket-toy/">OPEN POCKET TOY</a>')
    expect(t).not.toContain('PLAY')
  })
  it('PLAY only for a project that is done and whose page carries the policy', () => {
    const world = copyOfSample('day-20')
    const project = Project.parse(readJsonFile(world, 'projects/pocket-toy/project.json'))
    put(world, 'projects/pocket-toy/project.json', Project.parse({ ...project, status: 'done', reason: 'it plays' }))
    // Done, and the page has no policy: it cannot run, so it is not offered as playable.
    expect(windowOf(page(renderAt(world, 'day-20'), 'quest/index.html'), 'trials')).toContain('>OPEN POCKET TOY</a>')
    put(world, 'projects/pocket-toy/src/index.html', withPolicy(readFileSync(join(world, 'projects/pocket-toy/src/index.html'), 'utf8')))
    const t = windowOf(page(renderAt(world, 'day-20'), 'quest/index.html'), 'trials')
    expect(t).toContain('<a class="btn go" href="../projects/pocket-toy/">&#9654; PLAY POCKET TOY</a>')
    expect(t).toContain('>OPEN PUZZLE SHEET</a>')
  })
  it('the proposals that are not on trial, each with its stamp, and the way to all of them', () => {
    const p = windowOf(html, 'proposals')
    // The two on trial stand in the trials window above, and are not listed a second time.
    expect(p.match(/<li><span class="stamp/g)).toHaveLength(3)
    expect(p).not.toContain('proposals/tiny-prints/')
    expect(p).not.toContain('proposals/pocket-jam-entry/')
    expect(windowOf(html, 'trials')).toContain('<a href="../proposals/tiny-prints/">Sell tiny printable puzzles</a>')
    expect(p).toContain('<span class="stamp s-back">SENT BACK</span><span class="q-ptitle"><a href="../proposals/pattern-mugs/">Patterns on mugs</a></span><small class="quiet">Day 19. Checked once.</small>')
    expect(p).toContain('<a href="../proposals/">All 5 proposals, each with its facts and their marks</a>')
  })
  it('no proposals window when every proposal is on trial: the trials window has them', () => {
    const world = copyOfSample('day-20')
    for (const id of ['ads-on-my-site', 'pattern-mugs', 'puzzle-letter']) for (const f of [`${id}.md`, `${id}.check.json`]) rmSync(join(world, 'proposals', f), { force: true })
    const page20 = page(renderAt(world, 'day-20'), 'quest/index.html')
    expect(windowOf(page20, 'proposals')).toBe('')
    expect(windowOf(page20, 'trials')).toContain('proposals/pocket-jam-entry/')
    expect(page20).not.toContain(noProposalLine('Merge'))
  })
  it('the sample’s one power is the engine’s test adapter, taken back, in a file from before the mark: it is not shown, and the page says there is none', () => {
    expect(Powers.parse(readJsonFile(copyOfSample('day-20'), 'mind/powers.json')).map((p) => p.adapter)).toEqual([TEST_ADAPTER_ID])
    expect(windowOf(html, 'powers')).toBe('')
    expect(windowOf(html, 'not-yet')).toContain(`<p>${noPowersLine('Merge')}</p>`)
    expect(html).not.toContain('fake')
  })
  it('is short: the map and the hints are one line and a link each (change 4)', () => {
    expect(windowOf(html, 'ways')).toContain('<p>Merge has looked at 4 ways to earn: 2 it wants to propose, 1 not now, 1 no.</p><p class="quiet"><a href="ways/">The map of ways</a></p>')
    expect(windowOf(html, 'hints')).toContain('<p>Roman has sent 2 hints. Merge has answered 2.</p><p class="quiet"><a href="hints/">The hints and the answers</a></p>')
    expect(windowOf(html, 'rent')).toContain('<a href="ledger/">The whole ledger</a>')
    expect(html).not.toContain('q-way')
    expect(html).not.toContain('Have you looked at ads')
    // The one thing the sample does not have is a power a visitor may see: the window of what is not here yet holds that line and no other.
    expect(windowOf(html, 'not-yet').match(/<p>/g)).toHaveLength(1)
    for (const f of ['quest/ways/index.html', 'quest/hints/index.html', 'quest/ledger/index.html']) expect(existsSync(join(out, f)), f).toBe(true)
  })
  it('the windows stand in the order of decided 10.8', () => {
    const world = copyOfSample('day-20')
    put(world, 'mind/powers.json', Powers.parse([{ adapter: 'file-upload', proposal: 'tiny-prints', grantedAt: '2026-12-17T09:00:00+01:00', state: 'trial' }]))
    const html = page(renderAt(world, 'day-20'), 'quest/index.html')
    expect(html).not.toContain('id="not-yet"')
    const at = ['rent', 'trials', 'proposals', 'ways', 'powers', 'hints'].map((id) => html.indexOf(`id="${id}"`))
    expect(at.every((n) => n > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
})

describe('/quest/ when there is little', () => {
  it('day 1: the rent, and one window that says what is not here yet; no page that would be empty', () => {
    const out = renderAt(copyOfSample('day-1'), 'day-1')
    const html = page(out, 'quest/index.html')
    const n = windowOf(html, 'not-yet')
    for (const line of [NO_TRIAL_LINE, noProposalLine('Merge'), noWaysLine('Merge'), noPowersLine('Merge'), noHintLine('Roman')]) expect(n).toContain(`<p>${line}</p>`)
    for (const id of ['trials', 'proposals', 'ways', 'powers', 'hints']) expect(html).not.toContain(`id="${id}"`)
    expect(existsSync(join(out, 'quest/ways/index.html'))).toBe(false)
    expect(existsSync(join(out, 'quest/hints/index.html'))).toBe(false)
    expect(existsSync(join(out, 'quest/ledger/index.html'))).toBe(true)
  })
  it('a file that does not read is not an empty one', () => {
    const world = copyOfSample('day-20')
    put(world, 'mind/powers.json', '{ not json')
    put(world, 'quest/ways.json', { ways: 'many' })
    put(world, 'mind/hints.json', [{ id: 'x' }])
    const out = renderAt(world, 'day-20')
    const html = page(out, 'quest/index.html')
    expect(windowOf(html, 'not-yet')).toContain(POWERS_UNKNOWN_LINE)
    expect(html).not.toContain(noPowersLine('Merge'))
    expect(windowOf(html, 'ways')).toContain(WAYS_UNREADABLE_LINE)
    expect(windowOf(html, 'hints')).toContain(HINTS_UNREADABLE_LINE)
    expect(page(out, 'quest/ways/index.html')).toContain(WAYS_UNREADABLE_LINE)
    expect(page(out, 'quest/hints/index.html')).toContain(HINTS_UNREADABLE_LINE)
  })
  it('a trial past its 30 days says so, and a trial with no project has no project row', () => {
    const world = copyOfSample('day-20')
    rmSync(join(world, 'projects/pocket-toy'), { recursive: true })
    const t = windowOf(page(renderAt(world, 'day-20', { now: new Date('2027-01-20T14:00:00+01:00') }), 'quest/index.html'), 'trials')
    expect(t).toMatch(/<span>Day<\/span><span>\d+: the 30 days are over, and it waits for its review<\/span>/)
    expect(t.match(/<span>Project<\/span>/g)).toHaveLength(1)
  })
  it('the owner’s name and the forkling’s are the world’s', () => {
    const world = copyOfSample('day-20')
    put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), name: 'Patch', ownerName: 'Anna' })
    put(world, 'mind/powers.json', Powers.parse([{ adapter: 'file-upload', proposal: 'tiny-prints', grantedAt: '2026-12-17T09:00:00+01:00', state: 'trial' }]))
    const out = renderAt(world, 'day-20')
    const html = page(out, 'quest/index.html')
    expect(html).toContain('Anna has sent 2 hints. Patch has answered 2.')
    expect(html).toContain('Anna grants it, for one proposal.')
    expect(page(out, 'quest/ways/index.html')).toContain('<p>Anna’s part: one account</p>')
    expect(page(out, 'quest/ledger/index.html')).toContain('Anna writes each one on the ledger issue in Patch’s repo')
  })
})

describe('/quest/ways/: the map of ways', () => {
  const out = renderAt(copyOfSample('day-7'), 'day-7')
  const html = page(out, 'quest/ways/index.html')
  const w = windowOf(html, 'ways')
  it('every row, the dropped ones too, each with its verdict', () => {
    expect(w.match(/<li class="q-fact q-way">/g)).toHaveLength(4)
    // The verdicts are the uppercase stamps of the other pages, not lowercase chips.
    expect(w.match(/<span class="stamp s-kept">WILL PROPOSE<\/span>/g)).toHaveLength(2)
    expect(w).toContain('<span class="stamp s-no">NO</span>')
    expect(w).toContain('<span class="stamp s-later">NOT NOW</span>')
    expect(w).not.toContain('class="chip')
    expect(w).toContain('<p class="quiet">Written 10 Dec, day 1.</p>')
  })
  it('a row: the way, the allows-AI quote and whether it was found, what it pays, the owner’s part, what it needs, and why', () => {
    expect(w).toContain(
      [
        '<li class="q-fact q-way">',
        '<div class="q-wh"><p><strong>printables:</strong> A small shop <span class="quiet"><a href="https://shop.example.org/terms" rel="noopener noreferrer">shop.example.org/terms</a></span></p><span class="stamp s-kept">WILL PROPOSE</span></div>',
        '<p class="q-ai"><span class="mark ok">FOUND</span> Allows AI: “Items made with AI tools must be labelled as such.”</p>',
        '<p>Pays: a few dollars a sale <span class="quiet">(<a href="https://shop.example.org/fees" rel="noopener noreferrer">shop.example.org/fees</a>)</span></p>',
        '<p>Roman’s part: one account and a price</p>',
        '<p>Needs: a listing adapter</p>',
        '<blockquote class="q-data">Small, honest, and the rules allow it.</blockquote>',
        '</li>',
      ].join(''),
    )
  })
  it('a row whose page was not read says "page not read", and shows no quote as if it were found', () => {
    const row = w.slice(w.indexOf('writing contests'))
    expect(row).toContain('<p class="q-ai"><span class="mark none">PAGE NOT READ</span> Allows AI: page not read.</p>')
    expect(row).not.toContain('FOUND</span>')
  })
  it('a quote that was not on its page says so', () => {
    const world = copyOfSample('day-7')
    const map = WaysMap.parse(readJsonFile(world, 'quest/ways.json'))
    put(world, 'quest/ways.json', WaysMap.parse({ ...map, ways: [{ ...map.ways[0]!, allowsAi: { quote: 'Robots welcome.', found: false } }, { ...map.ways[1]!, allowsAi: { quote: '', found: false } }] }))
    const ways = windowOf(page(renderAt(world, 'day-7'), 'quest/ways/index.html'), 'ways')
    expect(ways).toContain('<span class="mark bad">NOT FOUND</span> Allows AI: “Robots welcome.”</p>')
    // The stamp says it once: no bracket repeats it.
    expect(ways).not.toContain('found on the page')
    expect(ways).toContain('<span class="mark none">NO QUOTE</span> Allows AI: it gives no words of the page for this.')
  })
  it('everything in a row is escaped', () => {
    const world = copyOfSample('day-7')
    const map = WaysMap.parse(readJsonFile(world, 'quest/ways.json'))
    const bad = '<img src=x onerror=alert(1)>'
    put(world, 'quest/ways.json', WaysMap.parse({ ...map, ways: [{ ...map.ways[0]!, kind: `k ${bad}`, place: `p ${bad}`, allowsAi: { quote: `q ${bad}`, found: true }, pay: `pay ${bad}`, romanPart: `part ${bad}`, needs: `n ${bad}`, reason: `r ${bad}` }] }))
    const text = page(renderAt(world, 'day-7'), 'quest/ways/index.html')
    expect(text).not.toContain('<img src=x')
    expect(text.match(/&lt;img src=x onerror=alert\(1\)&gt;/g)).toHaveLength(7)
  })
  it('links back to the quest', () => {
    expect(html).toContain('<p class="foot"><a href="../">The quest</a></p>')
    expect(html).toContain('<h1 class="headline q-headline">The map of ways</h1>')
  })
})

describe('/quest/hints/: the owner’s hints and the answers', () => {
  it('each hint with who and when, and the answer in the forkling’s words; newest first', () => {
    const h = windowOf(page(renderAt(copyOfSample('day-20'), 'day-20'), 'quest/hints/index.html'), 'hints')
    expect(h.match(/<li class="q-fact q-hint">/g)).toHaveLength(2)
    expect(h).toContain('<p class="q-who quiet">Roman, 18 Dec, day 9</p><blockquote class="q-data">Have you looked at ads on your own pages?</blockquote><p class="q-who quiet">Merge, 20 Dec, day 11</p><blockquote class="q-sr q-answer">I checked one ad network:')
    expect(h.indexOf('Stickers of your tile patterns?')).toBeLessThan(h.indexOf('Have you looked at ads'))
  })
  it('an unanswered hint says so, and a hint not passed on yet says that', () => {
    const world = copyOfSample('day-20')
    const hints = Hints.parse(readJsonFile(world, 'mind/hints.json') as unknown)
    put(world, 'mind/hints.json', Hints.parse([...hints, { id: 9002, at: '2026-12-28T21:00:00+01:00', text: 'What about <b>calendars</b>?', passedAt: '2026-12-29T08:00:00+01:00' }, { id: 9003, at: '2026-12-29T09:00:00+01:00', text: 'And postcards?' }]))
    const out = renderAt(world, 'day-20')
    const h = windowOf(page(out, 'quest/hints/index.html'), 'hints')
    expect(h).toContain('<blockquote class="q-data">What about &lt;b&gt;calendars&lt;/b&gt;?</blockquote><p class="q-who quiet">Merge has not answered this hint yet.</p>')
    expect(h).toContain('<blockquote class="q-data">And postcards?</blockquote><p class="q-who quiet">This hint has not been passed on to Merge yet.</p>')
    expect(h).not.toContain('<b>calendars')
    expect(windowOf(page(out, 'quest/index.html'), 'hints')).toContain('Roman has sent 4 hints. Merge has answered 2.')
  })
  it('an answer is escaped too', () => {
    const world = copyOfSample('day-20')
    const hints = Hints.parse(readJsonFile(world, 'mind/hints.json') as unknown)
    put(world, 'mind/hints.json', Hints.parse([{ ...hints[0]!, answer: 'No. <script>alert(1)</script>' }]))
    const text = page(renderAt(world, 'day-20'), 'quest/hints/index.html')
    expect(text).toContain('No. &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(text).not.toContain('<script>alert')
  })
})

describe('/quest/ledger/', () => {
  const budget = (over: Record<string, unknown> = {}) => BudgetLedger.parse({ month: '2026-12', serverUsd: 8, capUsd: 15, spentUsd: 6.1234, ...over })
  const credit = (at: string, usd: number, kind: Credit['kind'], source = 'shop', note = 'A PRIVATE NOTE'): Credit => ({ at, usd, source, note, kind })

  it('day 20: what was earned and where from, newest first, with the day and the proposal', () => {
    const out = renderAt(copyOfSample('day-20'), 'day-20')
    const m = windowOf(page(out, 'quest/ledger/index.html'), 'month-2026-12')
    expect(m).toContain('<h2>December 2026, so far</h2>')
    expect(m).toContain('<p class="q-amount"><strong>$31</strong> <span>of $23 earned this month</span></p><p class="q-rest">Rent covered. $8 over, kept for more AI usage this month.</p>')
    expect(m).toContain('<li><span class="q-amt">$19</span><span class="q-ptitle">from shop</span><small class="quiet">27 Dec, day 18. For “<a href="../../proposals/tiny-prints/">Sell tiny printable puzzles</a>”.</small></li>')
    expect(m).toContain('<li><span class="q-amt">$12</span><span class="q-ptitle">from jam</span><small class="quiet">22 Dec, day 13. For “<a href="../../proposals/pocket-jam-entry/">Enter the Pocket Jam with one small toy</a>”.</small></li>')
    expect(m.indexOf('$19')).toBeLessThan(m.indexOf('$12'))
  })
  it('gifts are one total a month, never a row', () => {
    const world = copyOfSample('day-20')
    const old = readJsonFile(world, 'brain/credits.json') as { credits: Credit[] }
    put(world, 'brain/credits.json', { credits: [...old.credits, credit('2026-12-14T10:00:00+01:00', 2.5, 'gift', 'roman')] })
    const m = windowOf(page(renderAt(world, 'day-20'), 'quest/ledger/index.html'), 'month-2026-12')
    expect(m).toContain('<p>Gifts this month, in total: $7.50. <span class="quiet">Gifts do not count toward the rent.</span></p>')
    expect(m.match(/<li>/g)).toHaveLength(2)
    expect(m).not.toContain('from roman')
  })
  it('no free note of any entry is on any page of the site', () => {
    const world = copyOfSample('day-20')
    const old = readJsonFile(world, 'brain/credits.json') as { credits: Credit[] }
    put(world, 'brain/credits.json', { credits: [...old.credits, credit('2026-12-15T10:00:00+01:00', 1, 'earned'), credit('2026-12-15T11:00:00+01:00', 1, 'gift'), credit('2026-12-15T12:00:00+01:00', 1, 'spent', 'surplus')] })
    const out = renderAt(world, 'day-20')
    for (const f of filesUnder(out).filter((x) => /\.(html|json|xml|js|txt)$/.test(x))) {
      const text = page(out, f)
      for (const note of ['A PRIVATE NOTE', 'tips on the jam page', 'puzzle sheet sales']) expect(text.includes(note), `${f}: ${note}`).toBe(false)
    }
  })
  it('what was spent from the surplus is a total, and the line under the amount follows it', () => {
    const world = copyOfSample('day-20')
    const old = readJsonFile(world, 'brain/credits.json') as { credits: Credit[] }
    put(world, 'brain/credits.json', { credits: [...old.credits, credit('2026-12-28T10:00:00+01:00', 3, 'spent', 'surplus')] })
    const m = windowOf(page(renderAt(world, 'day-20'), 'quest/ledger/index.html'), 'month-2026-12')
    expect(m).toContain('<p>Spent from what it earned over the rent: $3.</p>')
    expect(m).toContain('Rent covered. $5 over, kept for more AI usage this month.')
  })
  it('an entry counts in the month it was written in Stockholm time, and an earlier month has a window of its own', () => {
    const world = copyOfSample('day-20')
    const old = readJsonFile(world, 'brain/credits.json') as { credits: Credit[] }
    // 23:30 UTC on 30 November is 00:30 on 1 December in Stockholm; 22:30 UTC is still November there.
    put(world, 'brain/credits.json', { credits: [...old.credits, credit('2026-11-30T23:30:00Z', 4, 'earned', 'late'), credit('2026-11-30T22:30:00Z', 6, 'earned', 'early'), credit('2026-11-10T10:00:00+01:00', 9, 'gift', 'roman')] })
    const out = renderAt(world, 'day-20')
    const html = page(out, 'quest/ledger/index.html')
    const dec = windowOf(html, 'month-2026-12')
    const nov = windowOf(html, 'month-2026-11')
    expect(dec).toContain('<strong>$35</strong> <span>of $23 earned this month</span>')
    expect(dec).toContain('from late')
    expect(dec).not.toContain('from early')
    expect(nov).toContain('<h2>November 2026</h2>')
    expect(nov).toContain('<p class="q-amount"><strong>$6</strong> <span>earned</span></p>')
    expect(nov).toContain('<span class="q-amt">$6</span><span class="q-ptitle">from early</span><small class="quiet">30 Nov, day 1.</small>')
    expect(nov).toContain('<p>Gifts, in total: $9. <span class="quiet">Gifts do not count toward the rent.</span></p>')
    expect(html.indexOf('id="month-2026-12"')).toBeLessThan(html.indexOf('id="month-2026-11"'))
    // The front page and quest.json count the same month the same way.
    expect(QuestSummary.parse(JSON.parse(page(out, 'quest.json'))).earnedUsd).toBe(35)
  })
  it('a month with nothing earned says so', () => {
    const m = windowOf(page(renderAt(copyOfSample('day-1'), 'day-1'), 'quest/ledger/index.html'), 'month-2026-12')
    expect(m).toContain('<strong>$0</strong> <span>of $23 earned this month</span></p><p class="q-rest">Roman pays the rest: $23.</p>')
    expect(m).toContain('<p class="quiet">Nothing earned yet this month.</p>')
    expect(m).not.toContain('Gifts')
  })
  it('what the month cost so far and the cap, each from its file', () => {
    const world = copyOfSample('day-20')
    put(world, 'brain/budget.json', budget({ history: [{ month: '2026-11', spentUsd: 12.4, calls: 900 }] }))
    const out = renderAt(world, 'day-20')
    const html = page(out, 'quest/ledger/index.html')
    const c = windowOf(html, 'cost')
    expect(c).toContain('<p class="q-amount"><strong>$6.12</strong> <span>of AI usage so far this month</span></p>')
    expect(c).toContain('<p>The most AI usage it may have this month: $28. That is $15 set by Roman, plus $5 of gifts, plus $8 it earned over the rent.</p>')
    expect(c).toContain('<p>The server costs $8 a month.</p>')
    expect(c).toContain('<li><span class="q-amt">$12.40</span><span class="q-ptitle">of AI usage in November 2026</span></li>')
    const about = windowOf(html, 'about-ledger')
    expect(about).toContain('<code>brain/credits.json</code>')
    // A title that fits a phone, and the file names in the page's own font (v5.css), not the browser's monospace.
    expect(about).toContain('<h2>sources</h2>')
    expect(page(out, 'v5.css')).toContain('code { font: inherit; overflow-wrap: anywhere; }')
    expect(about).toContain('<code>brain/budget.json</code>')
    expect(about).toContain('An entry counts in the month it was written, Stockholm time.')
    expect(about).toContain('The notes on the entries are not shown.')
  })
  it('a cap with nothing added says only who set it', () => {
    const world = copyOfSample('day-1')
    put(world, 'brain/budget.json', budget({ spentUsd: 0 }))
    const c = windowOf(page(renderAt(world, 'day-1'), 'quest/ledger/index.html'), 'cost')
    expect(c).toContain('<strong>$0</strong> <span>of AI usage so far this month</span>')
    expect(c).toContain('<p>The most AI usage it may have this month: $15, set by Roman.</p>')
  })
  it('no budget file: what the month cost is not known, and no number stands in for it', () => {
    const c = windowOf(page(renderAt(copyOfSample('day-20'), 'day-20'), 'quest/ledger/index.html'), 'cost')
    expect(c).toContain(`<p>${BUDGET_MISSING_LINE}</p>`)
    expect(c).not.toContain('$')
    const world = copyOfSample('day-20')
    put(world, 'brain/budget.json', '{ "month": "December" }')
    const broken = windowOf(page(renderAt(world, 'day-20'), 'quest/ledger/index.html'), 'cost')
    expect(broken).toContain(`<p>${BUDGET_UNREADABLE_LINE}</p>`)
    expect(broken).not.toContain('$')
  })
  it('a budget file of another month does not pass for this month’s', () => {
    const world = copyOfSample('day-20')
    put(world, 'brain/budget.json', budget({ month: '2026-11', spentUsd: 11 }))
    const c = windowOf(page(renderAt(world, 'day-20'), 'quest/ledger/index.html'), 'cost')
    expect(c).toContain('<p>brain/budget.json is still of November 2026, so what December 2026 cost so far is not known yet.</p>')
    expect(c).not.toContain('$11')
    expect(c).not.toContain('so far this month')
  })
  it('no credits file, or one that does not read: nothing earned is claimed, and the cap does not count what is not known', () => {
    const world = copyOfSample('day-20')
    rmSync(join(world, 'brain/credits.json'))
    put(world, 'brain/budget.json', budget())
    const html = page(renderAt(world, 'day-20'), 'quest/ledger/index.html')
    expect(windowOf(html, 'ledger')).toContain(`<p>${CREDITS_MISSING_LINE}</p>`)
    expect(html).not.toContain('id="month-')
    expect(html).not.toContain('Rent covered')
    expect(windowOf(html, 'cost')).toContain('<p>The most AI usage it may have this month: $15, set by Roman.</p>')
    expect(windowOf(html, 'cost')).toContain('Gifts and what it earned over the rent add to that, and they are not known.')
    put(world, 'brain/credits.json', '{ "credits": [ { "usd": "lots" } ] }')
    expect(windowOf(page(renderAt(world, 'day-20'), 'quest/ledger/index.html'), 'ledger')).toContain(`<p>${CREDITS_UNREADABLE_LINE}</p>`)
  })
  it('where it came from is escaped', () => {
    const world = copyOfSample('day-20')
    put(world, 'brain/credits.json', { credits: [credit('2026-12-20T10:00:00+01:00', 2, 'earned', '<b>shop</b>')] })
    const text = page(renderAt(world, 'day-20'), 'quest/ledger/index.html')
    expect(text).toContain('from &lt;b&gt;shop&lt;/b&gt;')
    expect(text).not.toContain('<b>shop</b>')
  })
})

describe('the powers file in the engine’s own shape', () => {
  const power = (adapter: string, proposal: string, state: 'trial' | 'kept' | 'revoked', grantedAt: string) => ({ adapter, proposal, grantedAt, state })
  it('on trial, kept and taken back: the adapter, its state, when it was granted and for which proposal', () => {
    const world = copyOfSample('day-20')
    put(world, 'mind/powers.json', Powers.parse([power('file-upload', 'tiny-prints', 'trial', '2026-12-17T09:00:00+01:00'), power('jam-upload', 'pocket-jam-entry', 'kept', '2026-12-12T09:00:00+01:00'), power('old-one', 'gone-proposal', 'revoked', '2026-12-11T09:00:00+01:00')]))
    const p = windowOf(page(renderAt(world, 'day-20'), 'quest/index.html'), 'powers')
    expect(p).toContain('<li><span class="stamp s-trial">ON TRIAL</span><span class="q-ptitle">the “file-upload” adapter</span><small class="quiet">Granted 17 Dec, day 8, for “<a href="../proposals/tiny-prints/">Sell tiny printable puzzles</a>”.</small></li>')
    expect(p).toContain('A power is one way to act outside its own site. Roman grants it, for one proposal.')
    expect(p).toContain('<span class="stamp s-kept">KEPT</span><span class="q-ptitle">the “jam-upload” adapter</span>')
    expect(p).toContain('<span class="stamp s-dropped">TAKEN BACK</span><span class="q-ptitle">the “old-one” adapter</span><small class="quiet">Granted 11 Dec, day 2, for gone-proposal.</small>')
  })
  it('the test adapter is never shown as a power', () => {
    const world = copyOfSample('day-20')
    put(world, 'mind/powers.json', Powers.parse([power(TEST_ADAPTER_ID, 'tiny-prints', 'trial', '2026-12-17T09:00:00+01:00'), power('jam-upload', 'pocket-jam-entry', 'kept', '2026-12-12T09:00:00+01:00')]))
    const p = windowOf(page(renderAt(world, 'day-20'), 'quest/index.html'), 'powers')
    expect(p.match(/<li>/g)).toHaveLength(1)
    expect(p).toContain('the “jam-upload” adapter')
    expect(p).not.toContain(TEST_ADAPTER_ID)
    // Only the test adapter: there is no power to show, and the page says so.
    put(world, 'mind/powers.json', Powers.parse([power(TEST_ADAPTER_ID, 'tiny-prints', 'trial', '2026-12-17T09:00:00+01:00')]))
    const html = page(renderAt(world, 'day-20'), 'quest/index.html')
    expect(windowOf(html, 'powers')).toBe('')
    expect(windowOf(html, 'not-yet')).toContain(`<p>${noPowersLine('Merge')}</p>`)
  })
  it('a power the engine marked as a test adapter’s is never shown, whatever its id; an unmarked one is', () => {
    const world = copyOfSample('day-20')
    put(world, 'mind/powers.json', Powers.parse([{ ...power('pretend-two', 'tiny-prints', 'trial', '2026-12-17T09:00:00+01:00'), test: true }, power('jam-upload', 'pocket-jam-entry', 'kept', '2026-12-12T09:00:00+01:00')]))
    const p = windowOf(page(renderAt(world, 'day-20'), 'quest/index.html'), 'powers')
    expect(p.match(/<li>/g)).toHaveLength(1)
    expect(p).toContain('the “jam-upload” adapter')
    expect(p).not.toContain('pretend-two')
    put(world, 'mind/powers.json', Powers.parse([{ ...power('pretend-two', 'tiny-prints', 'kept', '2026-12-17T09:00:00+01:00'), test: true }]))
    const html = page(renderAt(world, 'day-20'), 'quest/index.html')
    expect(windowOf(html, 'powers')).toBe('')
    expect(windowOf(html, 'not-yet')).toContain(`<p>${noPowersLine('Merge')}</p>`)
    expect(html).not.toContain('pretend-two')
    expect(isTestPower({ adapter: 'jam-upload' })).toBe(false)
    expect(isTestPower({ adapter: TEST_ADAPTER_ID })).toBe(true)
    expect(isTestPower({ adapter: 'pretend-two', test: true })).toBe(true)
  })
  it('the engine’s test adapter carries the mark the site reads', () => {
    const src = readFileSync(fileURLToPath(new URL('../../mind/src/acts/fake-adapter.ts', import.meta.url)), 'utf8')
    expect(src).toMatch(/^\s+test: true,$/m)
  })
  it('the test adapter’s id is the engine’s own (apps/mind/src/acts/fake-adapter.ts)', () => {
    const src = readFileSync(fileURLToPath(new URL('../../mind/src/acts/fake-adapter.ts', import.meta.url)), 'utf8')
    expect(src.match(/^\s+id: '([^']+)',$/m)?.[1]).toBe(TEST_ADAPTER_ID)
  })
})

describe('the links of a v5 site', () => {
  /** Every address a page links to inside the site, as a file of the build. */
  const targets = (out: string, rel: string): string[] =>
    [...page(out, rel).matchAll(/href="([^"#]+)(?:#[^"]*)?"/g)]
      .map((m) => m[1]!)
      .filter((h) => !/^[a-z]+:/i.test(h))
      .map((h) => posix.normalize(posix.join(dirname(rel).replaceAll('\\', '/'), h)))
      .map((h) => (h.endsWith('/') || h === '.' ? `${h === '.' ? '' : h}index.html` : h))

  it.each(SAMPLE_WORLDS)('%s: no link on any page goes to a page the build did not write', (name) => {
    const out = renderAt(copyOfSample(name), name)
    const files = new Set(filesUnder(out))
    for (const rel of [...files].filter((f) => f.endsWith('.html') && !/^(works|projects\/[^/]+\/src)\//.test(f))) {
      for (const t of targets(out, rel)) expect(files.has(t), `${rel} links to ${t}`).toBe(true)
    }
  })

  it.each(SAMPLE_WORLDS)('%s: the front page now links the ledger and the quest, and every page can be reached from it', (name) => {
    const out = renderAt(copyOfSample(name), name)
    const front = page(out, 'index.html')
    expect(windowOf(front, 'rent')).toContain('<a href="quest/ledger/">The whole ledger</a>')
    const files = new Set(filesUnder(out))
    const seen = new Set(['index.html'])
    const queue = ['index.html']
    while (queue.length > 0) {
      const rel = queue.pop()!
      for (const t of targets(out, rel)) {
        if (!seen.has(t) && files.has(t) && t.endsWith('.html')) {
          seen.add(t)
          queue.push(t)
        }
      }
    }
    const pages = [...files].filter((f) => f.endsWith('.html') && !/^(works|projects\/[^/]+\/src|world)\//.test(f))
    // As in v4: these list pages are written even when the world has nothing for their link in the menu, and are then linked from nowhere.
    const EMPTY_LISTS = ['projects/index.html', 'requests/index.html', 'places/index.html', 'gallery/index.html', 'trails/index.html']
    expect(pages.filter((f) => !seen.has(f) && !EMPTY_LISTS.includes(f))).toEqual([])
  })

  it('day 20: the strip on the front page leads to the quest page', () => {
    const front = page(renderAt(copyOfSample('day-20'), 'day-20'), 'index.html')
    expect(windowOf(front, 'proposals')).toContain('<a href="quest/">All 5 proposals, the trials and the rent</a>')
  })
})
