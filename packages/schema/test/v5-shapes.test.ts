import { describe, expect, it } from 'vitest'
import {
  Act,
  Audience,
  Credit,
  creditKind,
  FieldNote,
  Forkling,
  formatFieldNote,
  formatProposal,
  Goals,
  Hint,
  hintTarget,
  Hints,
  Intention,
  linkMark,
  MAX_SESSION_TURNS,
  MindConfig,
  MindState,
  NowJson,
  parseFieldNote,
  parseHintTarget,
  parseProposal,
  PlanStep,
  Powers,
  Project,
  PROJECT_EXTENSIONS,
  PROJECT_EXTENSIONS_V5,
  ProjectSession,
  Proposal,
  ProposalCheck,
  ProposalReview,
  SearchDay,
  v5FileIssues,
  WaysMap,
  withLinkMark,
} from '../src/index.ts'

const AT = '2026-12-08T10:00:00+01:00'
const fact = (over: Record<string, unknown> = {}) => ({ claim: 'The jam accepts games made with AI tools.', url: 'https://example.org/jam', quote: 'AI-assisted entries are welcome', main: true, ...over })
const proposal = (over: Record<string, unknown> = {}) => ({
  id: 'small-jam-entry',
  title: 'Enter a small game jam',
  want: 'I want to enter one jam with a small toy and see if anyone plays it.',
  need: 'An account on the jam site, set up once by Roman.',
  risk: 'Nobody plays it, and an hour of Roman goes into the account.',
  measure: 'Plays counted on the jam page after 30 days, reported by Roman.',
  facts: [fact()],
  state: 'draft',
  createdAt: AT,
  ...over,
})

describe('the v5 switch and the config keys (decided 1)', () => {
  it('has v5 off, no blocklist, no act without asking, Sonnet building and Sonnet planning (read only under v5) when it says nothing', () => {
    const c = MindConfig.parse({})
    expect(c.v5).toEqual({ on: false })
    expect(c.blocklist).toEqual([])
    expect(c.actsWithoutAsking).toEqual([])
    expect(c.builderModel).toBe('claude-sonnet-5-5')
    expect(c.plannerModel).toBe('claude-sonnet-5-5')
  })
  it('turns v5 on and takes Roman entries, and refuses a key or model it does not know', () => {
    const c = MindConfig.parse({ v5: { on: true }, blocklist: ['example.com'], actsWithoutAsking: ['fake'], builderModel: 'claude-sonnet-5-5' })
    expect(c.v5.on).toBe(true)
    expect(MindConfig.safeParse({ v5: { on: true, extra: 1 } }).success).toBe(false)
    expect(MindConfig.safeParse({ builderModel: 'claude-opus-5-5' }).success).toBe(false)
    expect(MindConfig.parse({ plannerModel: 'claude-haiku-5-5' }).plannerModel).toBe('claude-haiku-5-5')
    expect(MindConfig.safeParse({ plannerModel: 'claude-opus-5-5' }).success).toBe(false)
    expect(MindConfig.safeParse({ blocklist: ['Example.COM'] }).success).toBe(false)
  })
})

describe('credits with kinds (spec v5 1.2, decided 6)', () => {
  it('reads an old credit as a gift, and earned, gift and spent by kind or by the earned flag', () => {
    const old = Credit.parse({ at: AT, usd: 5, source: 'roman' })
    expect(creditKind(old)).toBe('gift')
    expect(creditKind(Credit.parse({ at: AT, usd: 3.5, source: 'itch', earned: true, proposal: 'small-jam-entry', comment: 123 }))).toBe('earned')
    expect(creditKind(Credit.parse({ at: AT, usd: 4, source: 'roman', kind: 'spent' }))).toBe('spent')
  })
})

describe('forkling.json, the plan and projects gain optional fields', () => {
  const forkling = { name: 'Merge', species: 'cat', position: [0, 0, 0], intention: { type: 'sit', startedAt: AT, seed: 1, reason: 'Resting.' }, lastTickAt: AT, timezone: 'Europe/Stockholm' }
  it('takes dayOne and an https tipUrl, and still reads a file without them', () => {
    expect(Forkling.parse(forkling).dayOne).toBeUndefined()
    expect(Forkling.parse({ ...forkling, dayOne: '2026-12-10', tipUrl: 'https://ko-fi.com/merge' })).toMatchObject({ dayOne: '2026-12-10' })
    expect(Forkling.safeParse({ ...forkling, tipUrl: 'http://ko-fi.com/merge' }).success).toBe(false)
  })
  it('an intention may carry the plain line', () => {
    expect(Intention.parse({ ...forkling.intention, plain: 'drawing the title screen' }).plain).toBe('drawing the title screen')
    expect(Intention.safeParse({ ...forkling.intention, plain: 'x'.repeat(61) }).success).toBe(false)
  })
  it('a plan step takes plain, proposal, the fieldnote kind and a query', () => {
    const step = { verb: 'write', targetId: 'small-jam-entry', reason: 'What the jam taught me.', minutes: 30, plain: 'writing a field note', proposal: 'small-jam-entry', kind: 'fieldnote' }
    expect(PlanStep.parse(step)).toMatchObject({ kind: 'fieldnote', plain: 'writing a field note' })
    expect(PlanStep.parse({ verb: 'wander', targetId: 'who pays for tiny games', query: 'small game jam AI allowed', reason: 'To find out.', minutes: 30 }).query).toBe('small game jam AI allowed')
    expect(PlanStep.safeParse({ ...step, plain: 'x'.repeat(61) }).success).toBe(false)
    expect(PlanStep.safeParse({ ...step, kind: 'page' }).success).toBe(false)
  })
  it('the long goal may name the big work', () => {
    expect(Goals.parse({ long: { text: 'Finish the tide clock.', reason: 'It is mine.', setAt: AT, reviewedAt: AT, project: 'tide-clock' } }).long?.project).toBe('tide-clock')
  })
  it('a project may belong to a trial and carry its measure; a session says whether it looked; 40 turns; csv files', () => {
    const p = Project.parse({ id: 'tide-clock', name: 'Tide clock', aim: 'A clock.', started: AT, status: 'building', proposal: 'small-jam-entry', measure: 'Plays after 30 days.' })
    expect(p.proposal).toBe('small-jam-entry')
    expect(Project.parse({ id: 'tide-clock', name: 'Tide clock', aim: 'A clock.', started: AT, status: 'building' }).proposal).toBeUndefined()
    expect(ProjectSession.parse({ at: AT, caption: 'drew it', usd: 0.2, turns: 40, shot: null, broken: false, looked: true }).looked).toBe(true)
    expect(MAX_SESSION_TURNS).toBe(40)
    expect(PROJECT_EXTENSIONS).not.toContain('.csv')
    expect(PROJECT_EXTENSIONS_V5).toEqual([...PROJECT_EXTENSIONS, '.csv'])
  })
  it('mind state keeps the new prices when the Sunday reset has set them', () => {
    const prices = { fullWork: 150, expand: 50, trip: 3, tend: 2, sketch: 30, revisit: 1, reply: 0, rest: 0, propose: 160, fieldnote: 30 }
    expect(MindState.parse({ prices }).prices?.propose).toBe(160)
    // The map's own price (14 December 2026): absent until a Sunday moved it.
    expect(MindState.parse({ prices }).prices?.proposeMap).toBeUndefined()
    expect(MindState.parse({ prices: { ...prices, proposeMap: 46 } }).prices?.proposeMap).toBe(46)
  })
})

describe('proposals (decided 3.1)', () => {
  it('parses a proposal and fills the code-kept fields', () => {
    const p = Proposal.parse(proposal())
    expect(p).toMatchObject({ needs: [], opens: null, checks: 0, issue: null, sentAt: null, trial: null, history: [] })
  })
  it('wants exactly one main claim, 1 to 8 facts, https pages and quotes of 12 to 300 characters', () => {
    expect(Proposal.safeParse(proposal({ facts: [fact({ main: false })] })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ facts: [fact(), fact()] })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ facts: [] })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ facts: [fact(), ...Array.from({ length: 8 }, () => fact({ main: false }))] })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ facts: [fact({ url: 'http://example.org' })] })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ facts: [fact({ quote: 'too short' })] })).success).toBe(false)
  })
  it('keeps the four parts to 250 words together and the title to 60 characters', () => {
    expect(Proposal.safeParse(proposal({ want: 'word '.repeat(240) })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ title: 'x'.repeat(61) })).success).toBe(false)
  })
  it('a running trial has its dates, and checked is a state', () => {
    expect(Proposal.safeParse(proposal({ state: 'trial' })).success).toBe(false)
    expect(Proposal.safeParse(proposal({ state: 'trial', trial: { startedOn: '2026-12-10', endsOn: '2027-01-09' } })).success).toBe(true)
    // A trial ends 0 to 30 days after it starts, kept or not (a kept trial starts again on the day it was kept).
    for (const state of ['trial', 'kept'] as const) {
      expect(Proposal.safeParse(proposal({ state, trial: { startedOn: '2026-12-10', endsOn: '2027-01-10' } })).success).toBe(false)
      expect(Proposal.safeParse(proposal({ state, trial: { startedOn: '2026-12-10', endsOn: '2026-12-09' } })).success).toBe(false)
      expect(Proposal.safeParse(proposal({ state, trial: { startedOn: '2026-12-10', endsOn: '2026-12-10' } })).success).toBe(true)
    }
    expect(Proposal.safeParse(proposal({ state: 'checked' })).success).toBe(true)
  })
  it('round-trips through its file, history included', () => {
    const p = Proposal.parse(proposal({ state: 'returned', checks: 1, history: [{ at: AT, state: 'returned', reason: 'the main quote was not on the page' }] }))
    const text = formatProposal(p)
    expect(text.startsWith('---\nid: "small-jam-entry"\n')).toBe(true)
    expect(parseProposal(text)).toEqual(p)
    expect(parseProposal(text.replace(/\n/g, '\r\n'))).toEqual(p)
    expect(parseProposal('no front matter')).toBeNull()
  })
  it('a check holds the fact checks and the second reader', () => {
    const review = ProposalReview.parse({ facts: [{ supports: 'yes', why: 'The page says so.' }], unsupported: [], ruleBroken: { rule: null, forGood: false }, moreThanOneSetup: false, mainClaimChecked: true, romanPartMissing: '', measurable: true, verdict: 'send' })
    expect(ProposalCheck.parse({ proposal: 'small-jam-entry', checkedAt: AT, facts: [{ url: 'https://example.org/jam', found: true, readError: null }], review }).review?.verdict).toBe('send')
    expect(ProposalReview.safeParse({ ...review, verdict: 'maybe' }).success).toBe(false)
    // What it leaves out and what a page contradicts (Roman, 14 December 2026): none in an older check, at most 6 short lines each.
    expect(review).toMatchObject({ omissions: [], contradicted: [] })
    expect(ProposalReview.parse({ ...review, omissions: ['A fee is taken off.'], contradicted: ['It costs nothing.'] })).toMatchObject({ omissions: ['A fee is taken off.'], contradicted: ['It costs nothing.'] })
    expect(ProposalReview.safeParse({ ...review, omissions: Array.from({ length: 7 }, () => 'x') }).success).toBe(false)
    expect(ProposalReview.safeParse({ ...review, omissions: ['x'.repeat(201)] }).success).toBe(false)
    expect(ProposalReview.safeParse({ ...review, contradicted: Array.from({ length: 7 }, () => 'x') }).success).toBe(false)
  })
})

describe('acts and powers (decided 5)', () => {
  const act = { id: 'first-post', proposal: 'small-jam-entry', adapter: 'fake', targets: [{ place: 'fake', text: 'Hello.' }, { place: 'other', text: null }], files: ['post.txt'], sha256: 'a'.repeat(64), state: 'drafted' }
  it('takes several targets and fills link, issue and results', () => {
    expect(Act.parse(act)).toMatchObject({ link: null, issue: null, results: [] })
    expect(Act.safeParse({ ...act, state: 'unknown' }).success).toBe(true)
    expect(Act.safeParse({ ...act, files: ['../secret'] }).success).toBe(false)
    expect(Act.safeParse({ ...act, sha256: 'xyz' }).success).toBe(false)
  })
  it('powers are a list the server writes', () => {
    expect(Powers.parse([{ adapter: 'fake', proposal: 'small-jam-entry', grantedAt: AT, state: 'trial' }])[0]!.approvalsInARow).toBe(0)
    expect(Powers.safeParse([{ adapter: 'fake', proposal: 'small-jam-entry', grantedAt: AT, state: 'granted' }]).success).toBe(false)
    // The mark of a test adapter's power: absent unless written, and only ever `true`.
    const plain = Powers.parse([{ adapter: 'fake', proposal: 'small-jam-entry', grantedAt: AT, state: 'trial', approvalsInARow: 0 }])
    expect(Object.keys(plain[0]!)).not.toContain('test')
    expect(Powers.parse([{ adapter: 'fake', proposal: 'small-jam-entry', grantedAt: AT, state: 'trial', test: true }])[0]!.test).toBe(true)
    expect(Powers.safeParse([{ adapter: 'fake', proposal: 'small-jam-entry', grantedAt: AT, state: 'trial', test: false }]).success).toBe(false)
  })
  it('marks a link with the place and the act', () => {
    expect(linkMark('bluesky', 'first-post')).toBe('bluesky-first-post')
    expect(withLinkMark('https://example.org/merge/?a=1', 'bluesky', 'first-post')).toBe('https://example.org/merge/?a=1&from=bluesky-first-post')
  })
})

describe('the quest files (decided 4, 7.11, 13.5)', () => {
  const way = { kind: 'game jams', place: 'A small jam', url: 'https://example.org/jam', allowsAi: { quote: 'AI-assisted entries are welcome', found: true }, pay: 'nothing, prizes sometimes', evidenceUrl: null, romanPart: 'one account', needs: 'an upload adapter', verdict: 'propose', reason: 'Plays are countable.' }
  it('the map has at most 25 rows and an unread page is null', () => {
    expect(WaysMap.parse({ writtenAt: AT, ways: [way, { ...way, allowsAi: { quote: '', found: null }, verdict: 'not-now' }] }).ways).toHaveLength(2)
    expect(WaysMap.safeParse({ writtenAt: AT, ways: Array.from({ length: 26 }, () => way) }).success).toBe(false)
  })
  it('a field note round-trips and stays within 150 words', () => {
    const note = FieldNote.parse({ id: 'jams-say-yes', title: 'Jams say yes', from: 'small-jam-entry', finding: 'Small jams welcome AI help when it is said.', sources: [{ url: 'https://example.org/jam', quote: 'AI-assisted entries are welcome' }], state: 'published', writtenAt: AT, body: 'I read the rules twice.' })
    expect(parseFieldNote(formatFieldNote(note))).toEqual(note)
    expect(FieldNote.safeParse({ ...note, body: 'word '.repeat(151) }).success).toBe(false)
  })
  it('hints are a list, answered in at most 60 words, and answered by a reply to hint:<id>', () => {
    expect(Hints.parse([{ id: 42, at: AT, text: 'Have you looked at ads?' }])[0]).toMatchObject({ passedAt: null, answer: null })
    expect(Hint.safeParse({ id: 42, at: AT, text: 'Ads?', answer: 'word '.repeat(61), answeredAt: AT }).success).toBe(false)
    expect(hintTarget(42)).toBe('hint:42')
    expect(parseHintTarget('hint:42')).toBe(42)
    expect(parseHintTarget('note-42')).toBeNull()
  })
  it('a search day and the audience numbers', () => {
    expect(SearchDay.parse({ date: '2026-12-08', searches: [{ at: AT, query: 'game jam ai rules', results: [{ title: 'A jam', url: 'https://example.org/jam', cited: 'AI-assisted entries are welcome' }] }] }).searches).toHaveLength(1)
    expect(Audience.parse({}).weeks).toEqual([])
    expect(Audience.parse({ weeks: [{ week: '2026-W50', visitors: 3, returning: 1, notes: 0 }] }).weeks[0]!.byMark).toEqual({})
  })
  it('v5FileIssues checks a file by its path and leaves others alone', () => {
    expect(v5FileIssues('mind/hints.json', '[]')).toEqual([])
    expect(v5FileIssues('mind/hints.json', '{}')).toHaveLength(1)
    expect(v5FileIssues('proposals/a.md', 'nonsense')).toHaveLength(1)
    expect(v5FileIssues('proposals/a.md', formatProposal(Proposal.parse(proposal())))).toEqual([])
    expect(v5FileIssues('places/home.json', 'not json')).toEqual([])
  })
  it('now.json may carry the plain line and the quest', () => {
    const now = { updatedAt: AT, asleep: false, step: null, thought: null, mood: 'steady' }
    expect(NowJson.parse(now).quest).toBeUndefined()
    const quest = { day: 7, earnedUsd: 0, rentUsd: 23, ownUsd: 0, giftsUsd: 0, spentUsd: 0, capRaiseUsd: 0, trials: [], waiting: null, trying: 'scouting ways to earn' }
    expect(NowJson.parse({ ...now, plain: 'reading', quest }).quest).toEqual(quest)
  })
})
