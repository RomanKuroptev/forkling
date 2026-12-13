import { describe, expect, it } from 'vitest'
import { Proposal, type FieldNote, type ProposalInput, type WaysMap } from '@forkling/schema'
import { clockChange, DAY_MS, fieldNotesContext, hintsContext, latestTrialEnd, mapDue, proposalsContext, romanCommented, slotsUsedToday } from '../src/proposals/state.ts'

const TZ = 'Europe/Stockholm'
const NOW = Date.parse('2026-12-10T12:00:00Z')
const TODAY = '2026-12-10'

const proposal = (over: Partial<ProposalInput> = {}): Proposal =>
  Proposal.parse({
    id: 'small-thing',
    title: 'A small thing',
    want: 'I want to try a small thing.',
    need: 'Nothing but time.',
    risk: 'It may not work.',
    measure: 'One file exists after 30 days.',
    facts: [{ claim: 'The page says so.', url: 'https://example.com/a', quote: 'the page says so clearly', main: true }],
    state: 'draft',
    createdAt: '2026-12-01T10:00:00Z',
    ...over,
  })

const ways = (writtenAt: string): WaysMap => ({ writtenAt, ways: [] })

describe('the map is due (decided 4.1)', () => {
  it('is due when there is no map', () => {
    expect(mapDue(null, [])).toBe(true)
  })
  it('is not due when a map exists and no trial has ended', () => {
    expect(mapDue(ways('2026-12-01T10:00:00Z'), [proposal()])).toBe(false)
  })
  it('is due again when a trial ended after the map was written, and not once it is revised', () => {
    const ended = proposal({ state: 'dropped', history: [{ at: '2026-12-05T10:00:00Z', state: 'dropped', reason: 'Roman dropped it' }] })
    expect(latestTrialEnd([ended])).toBe(Date.parse('2026-12-05T10:00:00Z'))
    expect(mapDue(ways('2026-12-01T10:00:00Z'), [ended])).toBe(true)
    expect(mapDue(ways('2026-12-06T10:00:00Z'), [ended])).toBe(false)
  })
  it('does not count a no as a trial end', () => {
    const no = proposal({ state: 'no', history: [{ at: '2026-12-05T10:00:00Z', state: 'no', reason: 'Roman said no' }] })
    expect(latestTrialEnd([no])).toBeNull()
  })
})

describe('the day slots (decided 3.3.1)', () => {
  const base = { ways: null, tz: TZ, today: TODAY }
  it('counts propose steps started today, the map apart', () => {
    const recent = [
      { verb: 'propose', targetId: 'A new idea', at: '2026-12-10T08:00:00Z' },
      { verb: 'propose', targetId: 'ways', at: '2026-12-10T09:00:00Z' },
      { verb: 'propose', targetId: 'Yesterday', at: '2026-12-09T09:00:00Z' },
      { verb: 'wander', targetId: 'x', at: '2026-12-10T09:00:00Z' },
    ]
    expect(slotsUsedToday({ ...base, proposals: [], recent })).toEqual({ proposedToday: 1, mapToday: 1 })
  })
  it('uses no slot for ending a running trial', () => {
    const trial = proposal({ state: 'trial', trial: { startedOn: '2026-12-01', endsOn: '2026-12-31' } })
    expect(slotsUsedToday({ ...base, proposals: [trial], recent: [{ verb: 'propose', targetId: 'small-thing', at: '2026-12-10T08:00:00Z' }] }).proposedToday).toBe(0)
  })
  it('counts a draft made today and a map written today, from the files', () => {
    const drafted = proposal({ history: [{ at: '2026-12-10T08:30:00Z', state: 'draft', reason: 'written' }] })
    expect(slotsUsedToday({ proposals: [drafted], ways: ways('2026-12-10T07:00:00Z'), recent: [], tz: TZ, today: TODAY })).toEqual({ proposedToday: 1, mapToday: 1 })
  })
  it('uses the local day', () => {
    // 23:30 UTC on the 9th is 00:30 on the 10th in Stockholm.
    expect(slotsUsedToday({ ...base, proposals: [], recent: [{ verb: 'propose', targetId: 'Late', at: '2026-12-09T23:30:00Z' }] }).proposedToday).toBe(1)
  })
})

describe('the proposals context', () => {
  it('lists every proposal with its state and when it became later', () => {
    const later = proposal({ id: 'later-one', title: 'Later one', state: 'later', answeredAt: '2026-12-02T10:00:00Z' })
    const ctx = proposalsContext({ proposals: [later], ways: ways('2026-12-01T10:00:00Z'), recent: [], tz: TZ, today: TODAY })
    expect(ctx).toEqual({ known: [{ id: 'later-one', title: 'Later one', state: 'later', answeredAt: '2026-12-02T10:00:00Z', romanCommented: false }], mapDue: false, proposedToday: 0, mapToday: 0 })
  })
  it('knows Roman commented only from a comment newer than the sending', () => {
    const sent = proposal({ state: 'waiting', sentAt: '2026-12-05T10:00:00Z' })
    expect(romanCommented(sent)).toBe(false)
    expect(romanCommented({ ...sent, comments: [{ id: 1, at: '2026-12-04T10:00:00Z', text: 'old' }] } as Proposal)).toBe(false)
    expect(romanCommented({ ...sent, comments: [{ id: 2, at: '2026-12-06T10:00:00Z', text: 'Why?' }] } as Proposal)).toBe(true)
  })
})

describe('field notes and hints', () => {
  const note = (state: FieldNote['state'], checkedAt: string | null): FieldNote => ({ id: `n-${checkedAt}`, title: 'A note', from: 'ways', finding: 'One thing.', sources: [], state, writtenAt: '2026-12-01T10:00:00Z', checkedAt, body: 'Words.' })
  it('counts notes published in the last 7 days, one in work, and where a note may start', () => {
    const ctx = fieldNotesContext({ notes: [note('published', '2026-12-09T10:00:00Z'), note('published', '2026-12-01T10:00:00Z'), note('checking', null)], proposals: [proposal()], ways: ways('2026-12-01T10:00:00Z'), nowMs: NOW })
    expect(ctx.publishedThisWeek).toBe(1)
    expect(ctx.inWork).toBe(true)
    expect([...ctx.from]).toEqual(['small-thing', 'ways'])
    expect([...fieldNotesContext({ notes: [], proposals: [], ways: null, nowMs: NOW }).from]).toEqual([])
  })
  it('names the hints waiting and those overdue after 72 hours (HINT_LIMITS.dueHours)', () => {
    const hints = [
      { id: 1, at: '2026-12-07T10:00:00Z', text: 'An idea.', passedAt: '2026-12-07T11:00:00Z', answer: null, answeredAt: null },
      { id: 2, at: '2026-12-09T10:00:00Z', text: 'Another.', passedAt: '2026-12-10T09:00:00Z', answer: null, answeredAt: null },
      { id: 3, at: '2026-12-09T10:00:00Z', text: 'Answered.', passedAt: '2026-12-09T11:00:00Z', answer: 'I checked.', answeredAt: '2026-12-09T12:00:00Z' },
      { id: 4, at: '2026-12-10T10:00:00Z', text: 'Not passed on yet.', passedAt: null, answer: null, answeredAt: null },
    ]
    const ctx = hintsContext(hints, NOW)
    expect([...ctx.waiting]).toEqual(['hint:1', 'hint:2'])
    expect([...ctx.overdue]).toEqual(['hint:1'])
    // Its reply tries spent: still waiting, never overdue, so the plan check stops asking for a reply (the third review of #549).
    const spent = hintsContext(hints, NOW, (id) => id === 1)
    expect([...spent.waiting]).toEqual(['hint:1', 'hint:2'])
    expect([...spent.overdue]).toEqual([])
  })
})

describe('what time alone does (decided 3.2.7, 3.2.9)', () => {
  it('counts a review with no review entry in its history as due now (the fourth review of #547)', () => {
    const lost = proposal({ state: 'review', sentAt: '2026-12-01T10:00:00Z', issue: 4, trial: { startedOn: '2026-12-01', endsOn: '2026-12-31' }, history: [] } as never)
    const now = Date.parse('2027-01-02T10:00:00Z')
    const change = clockChange(lost, now)
    expect(change?.proposal).toMatchObject({ state: 'ended' })
    expect(change?.proposal.history.at(-1)!.at).toBe('2027-01-02T10:00:00.000Z')
  })
  it('treats a proposal with no label after 7 days as later, from the day the 7 days ran out', () => {
    const waiting = proposal({ state: 'waiting', sentAt: '2026-12-01T10:00:00Z', issue: 4 })
    expect(clockChange(waiting, Date.parse('2026-12-08T09:59:00Z'))).toBeNull()
    const change = clockChange(waiting, Date.parse('2026-12-08T10:00:00Z'))!
    expect(change.proposal).toMatchObject({ state: 'later', answeredAt: '2026-12-08T10:00:00.000Z' })
    expect(change.proposal.history.at(-1)).toMatchObject({ state: 'later' })
    expect(() => Proposal.parse(change.proposal)).not.toThrow()
  })
  it('ends a trial in review with no label 7 days after the review', () => {
    const review = proposal({ state: 'review', trial: { startedOn: '2026-11-01', endsOn: '2026-12-01' }, history: [{ at: '2026-12-01T09:00:00Z', state: 'review', reason: 'day 30' }] })
    expect(clockChange(review, Date.parse('2026-12-01T09:00:00Z') + 7 * DAY_MS - 1)).toBeNull()
    const change = clockChange(review, Date.parse('2026-12-08T09:00:00Z'))!
    expect(change.proposal.state).toBe('ended')
    expect(change.proposal.endReason).toMatch(/no label/)
    expect(latestTrialEnd([change.proposal])).toBe(Date.parse('2026-12-08T09:00:00Z'))
  })
  it('leaves every other state alone', () => {
    for (const state of ['draft', 'checked', 'later', 'no', 'kept'] as const) {
      const p = proposal({ state, ...(state === 'kept' ? { trial: { startedOn: '2026-12-01', endsOn: '2026-12-31' } } : {}) })
      expect(clockChange(p, NOW + 100 * DAY_MS)).toBeNull()
    }
  })
})
