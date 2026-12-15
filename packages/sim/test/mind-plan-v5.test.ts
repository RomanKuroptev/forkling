import { describe, expect, it } from 'vitest'
import { clampMinutes, MIND_VERBS, validateMindPlan, verbsAvailable, VERB_MINUTES, type MindPlanContext, type MindStep, type ProposalsContext } from '../src/mind-plan.ts'
import { PRICES, stepCost } from '../src/allowance.ts'
import { stationFor } from '../src/stations.ts'

const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 20, 9, 0, 0)
const BED = Date.UTC(2026, 11, 20, 22, 0, 0)

const ctx = (over: Partial<MindPlanContext> = {}): MindPlanContext => ({
  startMs: START,
  bedMs: BED,
  mood: { mood: 0, energy: 0.5 },
  pointsInHand: 1000,
  places: new Set(['home', 'workshop']),
  revisitable: new Set(),
  expandable: new Set(),
  canFound: false,
  notes: new Set(['n1']),
  wants: [],
  recent: [],
  used: { repliesToday: 0, foundThisWeek: 0 },
  lastExpandedPlace: null,
  ...over,
})
const proposals = (over: Partial<ProposalsContext> = {}): ProposalsContext => ({ known: [], mapDue: false, proposedToday: 0, mapToday: 0, ...over })
const known = (id: string, state: ProposalsContext['known'][number]['state'], over: Partial<ProposalsContext['known'][number]> = {}) => ({ id, title: `Title of ${id}`, state, answeredAt: null, romanCommented: false, ...over })

const rest = (): MindStep => ({ verb: 'rest', target: null, reason: 'A break.', minutes: 30 })
const wander = (over: Partial<MindStep> = {}): MindStep => ({ verb: 'wander', target: 'lighthouses', reason: 'I want to know.', minutes: 30, ...over })
const propose = (target: string, over: Partial<MindStep> = {}): MindStep => ({ verb: 'propose', target, reason: 'I think this could pay.', minutes: 45, ...over })
const write = (over: Partial<MindStep> = {}): MindStep => ({ verb: 'write', target: 'home', reason: 'A plaque.', minutes: 30, ...over })
const reply = (target: string): MindStep => ({ verb: 'reply', target, reason: 'An answer.', minutes: 10 })

const reasons = (steps: MindStep[], c: MindPlanContext) => {
  const r = validateMindPlan(steps, c)
  return r.ok ? [] : r.reasons
}

describe('the propose verb (spec v5 3.2, decided 3.3)', () => {
  it('is the eleventh verb, 30 to 60 minutes, at the desk, 160 points', () => {
    expect(MIND_VERBS.at(-1)).toBe('propose')
    expect(VERB_MINUTES.propose).toEqual([30, 60])
    expect(clampMinutes('propose', 90)).toBe(60)
    expect(stationFor('propose', undefined, new Set(['desk', 'home']))).toBe('desk')
    expect(stepCost({ verb: 'propose' })).toBe(160)
    expect(PRICES.propose).toBe(160)
  })

  it('sums a map revision at 50 and a proposal at 160 in the plan check (Roman, 14 December 2026)', () => {
    expect(PRICES.proposeMap).toBe(50)
    // A wander costs 3.
    const map = [wander(), propose('ways'), rest()]
    expect(reasons(map, ctx({ proposals: proposals({ mapDue: true }), pointsInHand: 53 }))).toEqual([])
    expect(reasons(map, ctx({ proposals: proposals({ mapDue: true }), pointsInHand: 52 }))).toEqual([expect.stringContaining('the plan costs 53 points and you have 52 in hand')])
    const proposal = [wander(), propose('Sell small prints'), rest()]
    expect(reasons(proposal, ctx({ proposals: proposals(), pointsInHand: 163 }))).toEqual([])
    expect(reasons(proposal, ctx({ proposals: proposals(), pointsInHand: 162 }))).toEqual([expect.stringContaining('the plan costs 163 points and you have 162 in hand')])
    // Both in one day, at the prices in force.
    const both = [propose('ways'), wander(), propose('Sell small prints')]
    expect(reasons(both, ctx({ proposals: proposals(), pointsInHand: 100, prices: { ...PRICES, propose: 120, proposeMap: 46 } }))).toEqual([expect.stringContaining('the plan costs 169 points and you have 100 in hand')])
  })

  it('is not a verb while v5 is off, and the message is the v4 one', () => {
    expect(verbsAvailable({})).not.toContain('propose')
    expect(reasons([wander(), propose('Sell prints'), rest()], ctx())).toEqual([expect.stringMatching(/"propose" is not one of the nine verbs \(wander, tend, revisit, expand, found, tinker, write, reply, rest\)$/)])
    expect(reasons([wander(), propose('Sell prints'), rest()], ctx({ buildAvailable: true }))).toEqual([expect.stringMatching(/not one of the ten verbs .*rest, build\)$/)])
    expect(reasons([wander(), { ...rest(), verb: 'dance' as never }, rest()], ctx({ buildAvailable: true, proposals: proposals() }))).toEqual([expect.stringMatching(/not one of the eleven verbs .*build, propose\)$/)])
  })

  it('takes a new title, one a day', () => {
    expect(reasons([wander(), propose('Sell small prints'), rest()], ctx({ proposals: proposals() }))).toEqual([])
    expect(reasons([propose('Sell small prints'), wander(), propose('Enter a jam')], ctx({ proposals: proposals() }))).toEqual([expect.stringContaining('step 3: one new or revised proposal a day')])
    expect(reasons([wander(), propose('Sell small prints'), rest()], ctx({ proposals: proposals({ proposedToday: 1 }) }))).toEqual([expect.stringContaining('one new or revised proposal a day')])
    expect(reasons([wander(), propose('ab'), rest()], ctx({ proposals: proposals() }))).toEqual([expect.stringContaining('3 to 60 characters')])
  })

  it('refuses a new proposal while one waits for Roman, or while the map is due', () => {
    expect(reasons([wander(), propose('Sell small prints'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'waiting')] }) }))).toEqual([expect.stringContaining('is waiting for Roman, and one proposal waits at a time')])
    expect(reasons([wander(), propose('Sell small prints'), rest()], ctx({ proposals: proposals({ mapDue: true }) }))).toEqual([expect.stringContaining('the map of ways is due first')])
  })

  it('revises the map in its own slot, once a day, also while the map is due', () => {
    expect(reasons([wander(), propose('ways'), propose('Sell small prints')], ctx({ proposals: proposals({ mapDue: true }) }))).toEqual([expect.stringContaining('the map of ways is due first')])
    expect(reasons([wander(), propose('ways'), rest()], ctx({ proposals: proposals({ mapDue: true, proposedToday: 1 }) }))).toEqual([])
    expect(reasons([wander(), propose('ways'), rest()], ctx({ proposals: proposals({ mapToday: 1 }) }))).toEqual([expect.stringContaining('revised at most once a day')])
  })

  it('revises a draft, a returned or a checked proposal by id or title, using the day slot', () => {
    for (const state of ['draft', 'returned', 'checked'] as const) expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', state)] }) })), state).toEqual([])
    expect(reasons([wander(), propose('Title of jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'returned')] }) }))).toEqual([])
    expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ proposedToday: 1, known: [known('jam', 'returned')] }) }))).toEqual([expect.stringContaining('one new or revised proposal a day')])
  })

  it('revises the waiting one only after Roman commented, and a later one only 14 days after', () => {
    expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'waiting')] }) }))).toEqual([expect.stringContaining('only after he comments')])
    expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'waiting', { romanCommented: true })] }) }))).toEqual([])
    const tenDays = new Date(START - 10 * 24 * HOUR).toISOString()
    const fifteenDays = new Date(START - 15 * 24 * HOUR).toISOString()
    expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'later', { answeredAt: tenDays })] }) }))).toEqual([expect.stringContaining('14 days after')])
    expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'later', { answeredAt: fifteenDays })] }) }))).toEqual([])
  })

  it('ends its own running trial without the day slot, and refuses a closed or checking one', () => {
    for (const state of ['trial', 'review', 'kept'] as const) expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ proposedToday: 1, known: [known('jam', state)] }) })), state).toEqual([])
    for (const state of ['no', 'failed', 'dropped', 'ended'] as const) expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', state)] }) })), state).toEqual([expect.stringContaining('it is closed')])
    expect(reasons([wander(), propose('jam'), rest()], ctx({ proposals: proposals({ known: [known('jam', 'checking')] }) }))).toEqual([expect.stringContaining('is being checked')])
  })
})

describe('ending a trial early costs nothing (decided 17.47)', () => {
  it('a propose step on a running trial is free, whatever the price of a proposal', () => {
    expect(stepCost({ verb: 'propose', endsTrial: true })).toBe(0)
    expect(stepCost({ verb: 'propose', endsTrial: true }, { ...PRICES, propose: 200 })).toBe(0)
    // Only a propose step ends a trial.
    expect(stepCost({ verb: 'wander', endsTrial: true })).toBe(PRICES.trip)
  })
  it('a Merge with no points for a proposal may still end its trial, by id or by title', () => {
    const short = { pointsInHand: 0, proposals: proposals({ known: [known('jam', 'trial')] }) }
    expect(reasons([propose('jam'), rest(), rest()], ctx(short))).toEqual([])
    expect(reasons([propose('title of JAM'), rest(), rest()], ctx(short))).toEqual([])
  })
  it('a new proposal and a revision still cost the price of a proposal', () => {
    expect(reasons([propose('A new way'), rest(), rest()], ctx({ pointsInHand: 10, proposals: proposals() }))).toEqual([expect.stringContaining(`${PRICES.propose} points`)])
    expect(reasons([propose('jam'), rest(), rest()], ctx({ pointsInHand: 10, proposals: proposals({ known: [known('jam', 'returned')] }) }))).toEqual([expect.stringContaining(`${PRICES.propose} points`)])
  })
})

describe('the step fields of v5', () => {
  it('a plain line is at most 60 characters', () => {
    expect(reasons([wander({ plain: 'reading about lighthouses' }), rest(), rest()], ctx())).toEqual([])
    expect(reasons([wander({ plain: 'x'.repeat(61) }), rest(), rest()], ctx())).toEqual([expect.stringContaining('plain line is over 60')])
  })
  it('a step may name a proposal only when it exists', () => {
    expect(reasons([wander({ proposal: 'jam' }), rest(), rest()], ctx())).toEqual([expect.stringContaining('there are no proposals here')])
    expect(reasons([wander({ proposal: 'jam' }), rest(), rest()], ctx({ proposals: proposals({ known: [known('jam', 'trial')] }) }))).toEqual([])
    expect(reasons([wander({ proposal: 'other' }), rest(), rest()], ctx({ proposals: proposals({ known: [known('jam', 'trial')] }) }))).toEqual([expect.stringContaining('there is no proposal "other"')])
  })
  it('a wander may carry a search only where search runs; its target stays the question', () => {
    expect(reasons([wander({ query: 'game jam ai rules' }), rest(), rest()], ctx())).toEqual([expect.stringContaining('search is not available here')])
    expect(reasons([wander({ query: 'game jam ai rules' }), rest(), rest()], ctx({ searchAvailable: true }))).toEqual([])
    expect(reasons([wander({ target: null, query: 'game jam ai rules' }), rest(), rest()], ctx({ searchAvailable: true }))).toEqual([expect.stringContaining('wander needs a topic')])
    expect(reasons([write({ query: 'x' }), rest(), wander()], ctx({ searchAvailable: true }))).toEqual([expect.stringContaining('only a wander can carry a search')])
  })
})

describe('field notes (decided 4.2)', () => {
  const notes = { publishedThisWeek: 0, inWork: false, from: new Set(['jam', 'ways']) }
  const note = (target = 'jam'): MindStep => write({ target, kind: 'fieldnote' })
  it('is a write step on a quest event, priced at 30', () => {
    expect(reasons([wander(), note(), rest()], ctx({ fieldnotes: notes }))).toEqual([])
    expect(reasons([wander(), note('ways'), rest()], ctx({ fieldnotes: notes }))).toEqual([])
    expect(stepCost({ verb: 'write', fieldnote: true })).toBe(30)
    expect(reasons([wander(), note('lighthouses'), rest()], ctx({ fieldnotes: notes }))).toEqual([expect.stringContaining('a field note starts from a proposal')])
    expect(reasons([wander(), { ...rest(), kind: 'fieldnote' }, rest()], ctx({ fieldnotes: notes }))).toEqual([expect.stringContaining('only a write step can be a field note')])
  })
  it('is not available while v5 is off', () => {
    expect(reasons([wander(), note(), rest()], ctx())).toEqual([expect.stringContaining('a field note is not available here')])
  })
  it('one at a time, at most 2 published in 7 days', () => {
    expect(reasons([wander(), note(), rest()], ctx({ fieldnotes: { ...notes, inWork: true } }))).toEqual([expect.stringContaining('one field note is in work at a time')])
    expect(reasons([note(), wander(), note()], ctx({ fieldnotes: notes }))).toEqual([expect.stringContaining('step 3: one field note is in work at a time')])
    expect(reasons([wander(), note(), rest()], ctx({ fieldnotes: { ...notes, publishedThisWeek: 2 } }))).toEqual([expect.stringContaining('at most 2 field notes')])
  })
})

describe("Roman's hints (decided 4.3)", () => {
  const hints = { waiting: new Set(['hint:42']), overdue: new Set<string>() }
  it('a reply to hint:<id> answers a waiting hint and is not one of the 5 replies a day', () => {
    expect(reasons([wander(), reply('hint:42'), rest()], ctx({ hints, used: { repliesToday: 5, foundThisWeek: 0 } }))).toEqual([])
    expect(reasons([wander(), reply('hint:7'), rest()], ctx({ hints }))).toEqual([expect.stringContaining('there is no waiting hint "hint:7"')])
    expect(reasons([wander(), reply('hint:42'), rest()], ctx())).toEqual([expect.stringContaining('there is no waiting hint')])
  })
  it('a hint that waited 72 hours must be in the plan', () => {
    const overdue = { waiting: new Set(['hint:42']), overdue: new Set(['hint:42']) }
    expect(reasons([wander(), rest(), wander({ target: 'tides' })], ctx({ hints: overdue }))).toEqual([expect.stringContaining('"hint:42" has waited 72 hours')])
    expect(reasons([wander(), reply('hint:42'), rest()], ctx({ hints: overdue }))).toEqual([])
  })
})
