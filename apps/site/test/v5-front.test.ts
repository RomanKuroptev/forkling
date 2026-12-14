import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Credits, Forkling, Goals, MindConfig, parseProposal, ProposalCheck, QuestSummary, RENT_USD, type Credit } from '@forkling/schema'
import { sampleNow, sampleWorldDir, SAMPLE_WORLDS } from '../../../test/fixtures/v5/samples.ts'
import { FRONT_SCRIPT } from '../src/front.ts'
import { CLOCK_IN_SOURCE, DAY_UNKNOWN, frontBodyV5, frontPicture, FRONT_SCRIPT_V5, headline, LIVE_STATUS_SOURCE, LOGBOOK_EMPTY, logbookEntry, MONEY_UNKNOWN, rentLine, whoLines, type FrontV5Input } from '../src/front5.ts'
import { copyOfSample, page, put, readJsonFile, renderAt, windowOf } from './v5-helpers.ts'

/**
 * Lane D, slice 1: the v5 front page, from the three sample worlds (day 1, day 7, day 20). Every number and every word of Merge's is read
 * from the world's files; the lines code writes are asserted word for word, because they are what Roman approved.
 */

describe('the sample worlds are the engine’s own shapes', () => {
  it.each(SAMPLE_WORLDS)('%s reads with the schemas the site reads it with, and has v5 on', (name) => {
    const w = sampleWorldDir(name)
    const json = (rel: string) => JSON.parse(readFileSync(join(w, rel), 'utf8')) as unknown
    expect(Forkling.parse(json('forkling.json')).dayOne).toBeTruthy()
    expect(MindConfig.parse(json('mind/config.json')).v5.on).toBe(true)
    Credits.parse(json('brain/credits.json'))
    Goals.parse(json('mind/goals.json'))
    for (const f of readdirSync(join(w, 'proposals'))) {
      if (f.endsWith('.md')) expect(parseProposal(readFileSync(join(w, 'proposals', f), 'utf8')), f).not.toBeNull()
      if (f.endsWith('.check.json')) ProposalCheck.parse(json(`proposals/${f}`))
    }
  })
})

describe('the v5 front page: day 1', () => {
  const out = renderAt(copyOfSample('day-1'), 'day-1')
  const html = page(out, 'index.html')
  it('has the headline with the name and the rent', () => {
    expect(html).toContain(`<h1 class="headline q-headline">Merge is an AI. It costs $${RENT_USD} a month to run. It is trying to earn that itself.</h1>`)
  })
  it('the rent window: day 1, $0, the owner pays the rest, and what it is trying is its plain line', () => {
    const rent = windowOf(html, 'rent')
    expect(rent).toContain('<span>DAY</span><b>1</b>')
    expect(rent).toContain(`<strong>$0</strong> <span>of $${RENT_USD} earned this month</span>`)
    expect(rent).toContain('<span class="q-fill" style="width:0%"></span>')
    expect(rent).not.toContain('q-extra')
    expect(rent).toContain('<p class="q-rest">Roman pays the rest: $23.</p>')
    expect(rent).toContain('Trying now: <strong>searching for ways to earn</strong>')
  })
  it('the face window says what it is doing in plain words, never the raw step', () => {
    const live = windowOf(html, 'live')
    expect(live).toContain('Right now: <strong id="live-plain">searching for ways to earn</strong>')
    expect(live).toContain("background-image:url('share.png')")
    expect(live).not.toContain('mind_write')
    expect(live).not.toContain('Working at the desk')
  })
  it('the logbook says the first entry comes tonight', () => {
    expect(windowOf(html, 'logbook')).toContain(`<p>${LOGBOOK_EMPTY}</p>`)
  })
  it('says who Merge is on the page itself, in code’s words when Merge has written nothing about itself', () => {
    const who = windowOf(html, 'who')
    for (const line of whoLines({ name: 'Merge', owner: 'Roman', rentUsd: RENT_USD, day: 1 })) expect(who).toContain(line.replaceAll("'", '&#39;'))
    expect(who).toContain('This is its first day')
    expect(windowOf(html, 'live')).toContain('<a class="btn" href="#who">who is Merge?</a>')
  })
  it('hides the windows that would be empty, and the v4 cards are gone', () => {
    expect(html).not.toContain('id="proposals"')
    expect(html).not.toContain('today.txt')
    expect(html).not.toContain('cards.js')
    expect(html).toContain('id="notebox"')
  })
  it('links the v5 stylesheet and script, and writes the quest numbers the server would serve', () => {
    expect(html).toContain('<link rel="stylesheet" href="v5.css">')
    expect(html).toContain('<script src="front5.js" defer></script>')
    expect(existsSync(join(out, 'v5.css'))).toBe(true)
    expect(QuestSummary.parse(JSON.parse(page(out, 'quest.json')))).toEqual(sampleNow('day-1').quest)
  })
})

describe('the v5 front page: day 7', () => {
  const out = renderAt(copyOfSample('day-7'), 'day-7')
  const html = page(out, 'index.html')
  it('shows the newest logbook entry in Merge’s words', () => {
    const log = windowOf(html, 'logbook')
    expect(log).toContain('<b class="q-logday">Day 6.</b>')
    expect(log).toContain('I sent my second proposal to Roman after the first try came back')
    expect(log).not.toContain('Day 6. I sent')
    expect(log).toContain('<a href="journal/2026-12-15.html">this entry</a>')
  })
  it('trying now is the running trial, linked to its page', () => {
    expect(windowOf(html, 'rent')).toContain('Trying now: <strong><a href="proposals/pocket-jam-entry/">Enter the Pocket Jam with one small toy</a></strong>')
    expect(windowOf(html, 'rent')).toContain('<b>7</b>')
  })
  it('the proposals are a short strip: a stamp and a title each, and a link to all of them', () => {
    const strip = windowOf(html, 'proposals')
    expect(strip).toContain('<li><span class="stamp s-wait">WAITING FOR ROMAN</span><span class="q-ptitle"><a href="proposals/tiny-prints/">Sell tiny printable puzzles</a></span></li>')
    expect(strip).toContain('<span class="stamp s-trial">ON TRIAL</span>')
    expect(strip).toContain('<a href="quest/">All 2 proposals, the trials and the rent</a>')
  })
  it('no "who is Merge?" window after the first day', () => {
    expect(html).not.toContain('id="who"')
    expect(windowOf(html, 'live')).toContain('<a class="btn" href="why/">who is Merge?</a>')
  })
  it('the quest numbers equal the sample’s now.json', () => {
    expect(QuestSummary.parse(JSON.parse(page(out, 'quest.json')))).toEqual(sampleNow('day-7').quest)
  })
})

describe('the v5 front page: day 20', () => {
  const out = renderAt(copyOfSample('day-20'), 'day-20')
  const html = page(out, 'index.html')
  it('over the rent: the bar passes its mark and the line says plainly what the surplus is', () => {
    const rent = windowOf(html, 'rent')
    expect(rent).toContain('<strong>$31</strong> <span>of $23 earned this month</span>')
    expect(rent).toContain('q-extra')
    expect(rent).toContain('q-mark')
    expect(rent).toContain('<p class="q-rest">Rent covered. $8 over, kept for more AI usage this month.</p>')
    expect(rent).not.toContain('pays the rest')
    expect(rent).toContain('<b>20</b>')
  })
  it('both trials are what it is trying now', () => {
    const rent = windowOf(html, 'rent')
    expect(rent).toContain('proposals/pocket-jam-entry/')
    expect(rent).toContain('proposals/tiny-prints/')
  })
  it('the strip shows the newest three of five', () => {
    const strip = windowOf(html, 'proposals')
    expect(strip.match(/<li>/g)).toHaveLength(3)
    expect(strip).toContain('<span class="stamp s-back">SENT BACK</span><span class="q-ptitle"><a href="proposals/pattern-mugs/">Patterns on mugs</a>')
    expect(strip).toContain('<span class="stamp s-no">NO</span><span class="q-ptitle q-struck">')
    expect(strip).toContain('All 5 proposals')
  })
  it('shows the tip link the owner set', () => {
    expect(windowOf(html, 'rent')).toContain('<a class="btn" href="https://tips.example.org/merge" rel="noopener noreferrer">TIP MERGE</a>')
  })
  it('the quest numbers equal the sample’s now.json', () => {
    expect(QuestSummary.parse(JSON.parse(page(out, 'quest.json')))).toEqual(sampleNow('day-20').quest)
  })
  it('every link on the page goes to a page this build wrote', () => {
    const hrefs = [...html.matchAll(/href="([^"#]+)"/g)].map((m) => m[1]!).filter((h) => !/^https?:/.test(h))
    expect(hrefs.length).toBeGreaterThan(8)
    for (const h of hrefs) expect(existsSync(join(out, h.endsWith('/') ? `${h}index.html` : h)), h).toBe(true)
  })
})

describe('the name, the owner and the money are the world’s', () => {
  it('another forkling with another owner: no line of code’s says Merge or Roman', () => {
    const world = copyOfSample('day-7')
    put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), name: 'Patch', ownerName: 'Anna' })
    const html = page(renderAt(world, 'day-7'), 'index.html')
    expect(html).toContain('Patch is an AI. It costs $23 a month to run.')
    expect(windowOf(html, 'rent')).toContain('Anna pays the rest: $23.')
    expect(windowOf(html, 'proposals')).toContain('WAITING FOR ANNA')
    expect(windowOf(html, 'rent')).not.toContain('Roman')
    expect(windowOf(html, 'proposals')).not.toContain('Roman')
    expect(windowOf(html, 'live')).toContain('who is Patch?')
    // Merge's own writing is shown as written: its logbook still says the name it used.
    expect(windowOf(html, 'logbook')).toContain('proposal to Roman')
  })
  it('waiting with no trial: "waiting for <owner>"', () => {
    const world = copyOfSample('day-7')
    put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), ownerName: 'Anna' })
    rmSync(join(world, 'proposals/pocket-jam-entry.md'))
    const html = page(renderAt(world, 'day-7'), 'index.html')
    expect(windowOf(html, 'rent')).toContain('Trying now: waiting for Anna: <strong><a href="proposals/tiny-prints/">Sell tiny printable puzzles</a></strong>')
  })
  const credit = (usd: number, kind: Credit['kind']): Credit => Credits.parse({ credits: [{ at: '2026-12-20T10:00:00+01:00', usd, source: 'shop', kind }] }).credits[0]!
  const withCredits = (credits: Credit[]) => {
    const world = copyOfSample('day-20')
    put(world, 'brain/credits.json', { credits })
    return windowOf(page(renderAt(world, 'day-20'), 'index.html'), 'rent')
  }
  it('part of the rent earned', () => {
    const rent = withCredits([credit(3.5, 'earned')])
    expect(rent).toContain('<strong>$3.50</strong>')
    expect(rent).toContain('Roman pays the rest: $19.50.')
    expect(rent).toContain('style="width:15.2%"')
  })
  it('exactly the rent', () => {
    expect(withCredits([credit(RENT_USD, 'earned')])).toContain('<p class="q-rest">Rent covered this month.</p>')
  })
  it('a gift is not earned', () => {
    expect(withCredits([credit(50, 'gift')])).toContain('Roman pays the rest: $23.')
  })
  it('more over the rent than a month may add: says how much of it counts', () => {
    expect(withCredits([credit(60, 'earned')])).toContain('Rent covered. $37 over; $20 of it is kept for more AI usage this month, the most allowed for now.')
  })
  it('what was spent from the surplus is not said to be kept', () => {
    expect(withCredits([credit(31, 'earned'), credit(8, 'spent')])).toContain('<p class="q-rest">Rent covered this month.</p>')
  })
  it('the lines, as functions', () => {
    expect(headline('Merge', 23)).toBe('Merge is an AI. It costs $23 a month to run. It is trying to earn that itself.')
    expect(rentLine({ earnedUsd: 31, rentUsd: 0, ownUsd: 8, capRaiseUsd: 8 }, 23, 'Roman')).toBe('Rent covered. $8 over, kept for more AI usage this month.')
  })
})

describe('what is not known is said, never invented', () => {
  it('no ledger file: no amount and no bar', () => {
    const world = copyOfSample('day-20')
    rmSync(join(world, 'brain/credits.json'))
    const rent = windowOf(page(renderAt(world, 'day-20'), 'index.html'), 'rent')
    expect(rent).toContain(MONEY_UNKNOWN)
    expect(rent).toContain('<strong>$?</strong>')
    expect(rent).not.toContain('q-meter')
    expect(rent).not.toContain('pays the rest')
    expect(rent).not.toContain('Rent covered')
  })
  it('a ledger file that does not read is not an empty ledger', () => {
    const world = copyOfSample('day-20')
    put(world, 'brain/credits.json', '{ "credits": [ { "usd": "lots" } ] }')
    expect(windowOf(page(renderAt(world, 'day-20'), 'index.html'), 'rent')).toContain(MONEY_UNKNOWN)
  })
  it('no day one: no day number', () => {
    const world = copyOfSample('day-7')
    const { dayOne: _dayOne, ...rest } = readJsonFile(world, 'forkling.json')
    put(world, 'forkling.json', rest)
    const rent = windowOf(page(renderAt(world, 'day-7'), 'index.html'), 'rent')
    expect(rent).toContain('<span>DAY</span><b>?</b>')
    expect(rent).toContain(DAY_UNKNOWN)
  })
  it('a step with no plain line is "busy"', () => {
    const world = copyOfSample('day-7')
    const f = readJsonFile(world, 'forkling.json')
    const { plain: _plain, ...intention } = f.intention as Record<string, unknown>
    put(world, 'forkling.json', { ...f, intention })
    expect(windowOf(page(renderAt(world, 'day-7'), 'index.html'), 'live')).toContain('<strong id="live-plain">busy</strong>')
  })
  it('asleep: says asleep', () => {
    const world = copyOfSample('day-7')
    put(world, 'forkling.json', { ...readJsonFile(world, 'forkling.json'), asleep: true })
    const html = page(renderAt(world, 'day-7'), 'index.html')
    expect(windowOf(html, 'live')).toContain('<strong id="live-plain">asleep</strong>')
    expect(html).toContain('id="sleep-dialog"')
  })
})

describe('who is Merge, on the first day', () => {
  it('Merge’s own words when it has written them, escaped', () => {
    const world = copyOfSample('day-1')
    put(world, 'self/about.md', '# About me\n\nI am Merge. <script>alert(1)</script> I count tides.\n')
    const who = windowOf(page(renderAt(world, 'day-1'), 'index.html'), 'who')
    expect(who).toContain('In Merge&#39;s own words:')
    expect(who).toContain('I am Merge. &lt;script&gt;alert(1)&lt;/script&gt; I count tides.')
    expect(who).not.toContain('<script>')
    expect(who).not.toContain('This is its first day')
  })
  it('else the notes it keeps for itself', () => {
    const world = copyOfSample('day-1')
    put(world, 'self/page.md', 'Check the jam rules twice.\n')
    const who = windowOf(page(renderAt(world, 'day-1'), 'index.html'), 'who')
    expect(who).toContain('From the notes Merge keeps for itself:')
    expect(who).toContain('Check the jam rules twice.')
  })
  it('a later day with no logbook entry yet still says who it is, without calling it the first day', () => {
    const world = copyOfSample('day-7')
    rmSync(join(world, 'journal/2026-12-15.md'))
    const who = windowOf(page(renderAt(world, 'day-7'), 'index.html'), 'who')
    expect(who).toContain('There is little here yet.')
    expect(who).not.toContain('first day')
  })
})

describe('everything Merge wrote is escaped', () => {
  it('the logbook, the plain line and a proposal title', () => {
    const world = copyOfSample('day-7')
    put(world, 'journal/2026-12-16.md', '# Day 7\n\n*2026-12-16*\n\nDay 7. <img src=x onerror=alert(1)> [a link](https://example.org) **bold**\n')
    const f = readJsonFile(world, 'forkling.json')
    put(world, 'forkling.json', { ...f, intention: { ...(f.intention as object), plain: '<b>bold</b> & "quotes"' } })
    put(world, 'proposals/tiny-prints.md', readFileSync(join(world, 'proposals/tiny-prints.md'), 'utf8').replace('title: "Sell tiny printable puzzles"', 'title: "<i>Sell</i> tiny puzzles"'))
    const html = page(renderAt(world, 'day-7'), 'index.html')
    expect(html).not.toContain('<img src=x')
    expect(windowOf(html, 'logbook')).toContain('&lt;img src=x onerror=alert(1)&gt; [a link](https://example.org) **bold**')
    expect(windowOf(html, 'logbook')).not.toContain('<a href="https://example.org"')
    expect(windowOf(html, 'live')).toContain('&lt;b&gt;bold&lt;/b&gt; &amp; &quot;quotes&quot;')
    expect(windowOf(html, 'proposals')).toContain('&lt;i&gt;Sell&lt;/i&gt; tiny puzzles')
  })
})

describe('the picture in the forkling’s window', () => {
  const input = (over: Partial<FrontV5Input>): FrontV5Input => ({
    name: 'Merge',
    owner: 'Roman',
    asleep: false,
    lastSeen: 'now',
    timezone: 'Europe/Stockholm',
    plain: 'resting',
    quest: sampleNow('day-7').quest!,
    rentUsd: RENT_USD,
    moneyKnown: true,
    logbook: null,
    proposals: [],
    proposalCount: 0,
    who: null,
    picture: frontPicture(),
    tipUrl: null,
    links: { ledger: null, quest: null, proposals: null, proposal: () => null, logbook: 'journal/', entry: (d) => `journal/${d}.html`, about: 'why/' },
    notes: [],
    mailbox: null,
    viewerUrl: null,
    mindUrl: null,
    wakeMs: 0,
    boot: [],
    ...over,
  })
  it('is the plain face today', () => {
    expect(frontPicture()).toEqual({ kind: 'face' })
    expect(frontBodyV5(input({}))).toContain("class=\"still q-face\" role=\"img\" aria-label=\"Merge's desktop\" style=\"background-image:url('share.png')\"")
  })
  it('the seam: a still of the world replaces it and nothing else changes', () => {
    const face = frontBodyV5(input({}))
    const still = frontBodyV5(input({ picture: { kind: 'still', src: "world-still (1).png", alt: 'The world, this morning' } }))
    expect(still).toContain("class=\"still q-world\" role=\"img\" aria-label=\"The world, this morning\" style=\"background-image:url('world-still%20%281%29.png')\"")
    expect(still.replace(/<div class="still[^>]*>/, '')).toBe(face.replace(/<div class="still[^>]*>/, ''))
  })
  it('links to the ledger and the quest page only when they are built', () => {
    const none = frontBodyV5(input({ proposals: [{ id: 'a', title: 'A', state: 'checked' }], proposalCount: 1 }))
    expect(none).not.toContain('The whole ledger')
    expect(windowOf(none, 'proposals')).not.toContain('<a href')
    expect(windowOf(none, 'rent')).not.toContain('<a href')
    const both = frontBodyV5(input({ proposals: [{ id: 'a', title: 'A', state: 'checked' }], proposalCount: 1, links: { ledger: 'ledger/', quest: 'quest/', proposals: 'proposals/', proposal: (id) => `proposals/${id}/`, logbook: 'journal/', entry: (d) => `journal/${d}.html`, about: 'about/' } }))
    expect(both).toContain('<a href="ledger/">The whole ledger</a>')
    expect(none).not.toContain('q-more')
    expect(frontBodyV5(input({ more: [['Why? <b>', 'why/']] }))).toContain('<p class="foot q-more">More of Merge&#39;s pages: <a href="why/">Why? &lt;b&gt;</a></p>')
    expect(both).toContain('<a href="quest/">The proposal, the trials and the rent</a>')
  })
})

describe('front5.js', () => {
  it('shows the plain line from the server, or "busy", and never the raw step', () => {
    expect(FRONT_SCRIPT).toContain('now.step.verb')
    expect(FRONT_SCRIPT_V5).not.toContain('now.step.verb')
    expect(FRONT_SCRIPT_V5).not.toContain('now.step.reason')
    expect(FRONT_SCRIPT_V5).toContain("document.getElementById('live-plain')")
    expect(FRONT_SCRIPT_V5).toContain("now.plain : 'busy'")
    expect(FRONT_SCRIPT_V5).toContain('textContent')
    expect(FRONT_SCRIPT_V5).not.toContain('innerHTML')
    expect(() => new Function(FRONT_SCRIPT_V5)).not.toThrow()
  })
})

describe('the time the server last answered is said in the forkling’s time zone, as the taskbar clock is', () => {
  // The same lines the page runs: the two helpers are text, built here into functions.
  const helpers = new Function(`${CLOCK_IN_SOURCE}\n${LIVE_STATUS_SOURCE}\nreturn { clockIn: clockIn, liveStatus: liveStatus }`)() as { clockIn: (iso: unknown, tz: string) => string; liveStatus: (iso: unknown, tz: string, city: string | null) => string }
  const TZ = 'Europe/Stockholm'
  /** The taskbar's clock, as `render.ts` writes it at build time. */
  const taskbar = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))

  it('"updated 14:00 Stockholm", whatever offset the server wrote the time with', () => {
    expect(helpers.liveStatus('2026-12-10T14:00:00+01:00', TZ, 'Stockholm')).toBe('Live from the server, updated 14:00 Stockholm.')
    expect(helpers.liveStatus('2026-12-10T13:00:00.000Z', TZ, 'Stockholm')).toBe('Live from the server, updated 14:00 Stockholm.')
    expect(helpers.liveStatus('2026-12-10T08:00:00-05:00', TZ, 'Stockholm')).toBe('Live from the server, updated 14:00 Stockholm.')
  })
  it('across the change to summer time and back', () => {
    // 29 March 2026: 02:00 becomes 03:00 in Stockholm. 25 October 2026: 03:00 becomes 02:00.
    expect(helpers.clockIn('2026-03-29T00:59:00Z', TZ)).toBe('01:59')
    expect(helpers.clockIn('2026-03-29T01:00:00Z', TZ)).toBe('03:00')
    expect(helpers.clockIn('2026-07-01T12:00:00Z', TZ)).toBe('14:00')
    expect(helpers.clockIn('2026-10-25T00:59:00Z', TZ)).toBe('02:59')
    expect(helpers.clockIn('2026-10-25T01:00:00Z', TZ)).toBe('02:00')
    expect(helpers.clockIn('2026-12-31T23:30:00Z', TZ)).toBe('00:30')
    for (const iso of ['2026-03-29T00:59:00Z', '2026-03-29T01:00:00Z', '2026-07-01T12:00:00Z', '2026-10-25T00:59:00Z', '2026-10-25T01:00:00Z']) expect(helpers.clockIn(iso, TZ)).toBe(taskbar(iso))
  })
  it('a time that does not read, or none: no time is said', () => {
    for (const bad of [undefined, null, '', 'soon', 42n]) expect(helpers.liveStatus(bad, TZ, 'Stockholm')).toBe('Live from the server.')
    expect(helpers.liveStatus('2026-12-10T13:00:00Z', 'Nowhere/Land', 'Land')).toBe('Live from the server.')
    expect(helpers.liveStatus('2026-12-10T13:00:00Z', TZ, null)).toBe('Live from the server, updated 14:00.')
  })
  it('front5.js uses them, and never calls the server’s time UTC', () => {
    expect(FRONT_SCRIPT).toContain("' UTC'")
    expect(FRONT_SCRIPT_V5).not.toContain('UTC')
    expect(FRONT_SCRIPT_V5).not.toContain('slice(11, 16)')
    expect(FRONT_SCRIPT_V5).toContain(CLOCK_IN_SOURCE)
    expect(FRONT_SCRIPT_V5).toContain("status.textContent = liveStatus(now.updatedAt, box.getAttribute('data-tz'), box.getAttribute('data-city'))")
  })
  it('the live window carries the zone and its city', () => {
    const html = page(renderAt(copyOfSample('day-20'), 'day-20'), 'index.html')
    expect(windowOf(html, 'live')).toContain('data-tz="Europe/Stockholm"')
    expect(windowOf(html, 'live')).toContain('data-city="Stockholm"')
  })
})

describe('logbookEntry', () => {
  it('takes the heading as the label and leaves the words as written', () => {
    expect(logbookEntry({ date: '2026-12-28', text: '# Day 19\n\n*2026-12-28*\n\nDay 19. The sheet sold.\n\nMore tomorrow.\n' })).toEqual({ date: '2026-12-28', label: 'Day 19', text: 'The sheet sold.\n\nMore tomorrow.' })
    expect(logbookEntry({ date: '2026-11-02', text: 'I watched the rock.\n' })).toEqual({ date: '2026-11-02', label: '2026-11-02', text: 'I watched the rock.' })
  })
})
