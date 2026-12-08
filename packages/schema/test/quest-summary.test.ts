import { describe, expect, it } from 'vitest'
import { Credit, dayNumber, earnedCapRaiseUsd, localDateIn, monthMoney, Proposal, questSummary, QuestSummary, type QuestFiles } from '../src/index.ts'

const TZ = 'Europe/Stockholm'
const NOW = Date.parse('2026-12-20T12:00:00+01:00')
const credit = (usd: number, kind: 'earned' | 'gift' | 'spent', at = '2026-12-05T10:00:00+01:00') => Credit.parse({ at, usd, source: 'ledger', kind })
const prop = (id: string, state: string, over: Record<string, unknown> = {}) =>
  Proposal.parse({
    id,
    title: `Try ${id}`,
    want: 'Want.',
    need: 'Need.',
    risk: 'Risk.',
    measure: `Measure of ${id}.`,
    facts: [{ claim: 'A claim.', url: 'https://example.org/', quote: 'the words on the page', main: true }],
    state,
    createdAt: '2026-12-01T10:00:00+01:00',
    ...over,
  })
const files = (over: Partial<QuestFiles> = {}): QuestFiles => ({ forkling: { dayOne: '2026-12-01', timezone: TZ }, credits: [], proposals: [], projects: [], goals: {}, ...over })

describe('dayNumber and the local date', () => {
  it('day 1 is dayOne itself', () => {
    expect(dayNumber('2026-12-01', '2026-12-01')).toBe(1)
    expect(dayNumber('2026-12-01', '2026-12-20')).toBe(20)
    expect(dayNumber('2026-12-30', '2027-01-02')).toBe(4)
  })
  it('the month turns at local midnight', () => {
    expect(localDateIn(TZ, Date.parse('2026-11-30T23:30:00Z'))).toBe('2026-12-01')
    expect(monthMoney([credit(5, 'earned', '2026-11-30T23:30:00Z')], '2026-12', TZ).earnedUsd).toBe(5)
    expect(monthMoney([credit(5, 'earned', '2026-11-30T22:30:00Z')], '2026-12', TZ).earnedUsd).toBe(0)
  })
})

describe('the cap raise from earned money (decided 6.5, 6.6; the money rules of section 14)', () => {
  it('$10 earned leaves the cap, $30 raises it by $7, earned 350 by at most $20, and spent and gifts lower nothing else', () => {
    expect(earnedCapRaiseUsd([credit(10, 'earned')], '2026-12', TZ)).toBe(0)
    expect(earnedCapRaiseUsd([credit(30, 'earned')], '2026-12', TZ)).toBe(7)
    expect(earnedCapRaiseUsd([credit(350, 'earned')], '2026-12', TZ)).toBe(20)
    expect(earnedCapRaiseUsd([credit(30, 'earned'), credit(4, 'spent')], '2026-12', TZ)).toBe(3)
    expect(earnedCapRaiseUsd([credit(30, 'gift')], '2026-12', TZ)).toBe(0)
  })
})

describe('questSummary (decided 10.1, 10.4)', () => {
  it('day 1, nothing earned: Roman pays it all and Merge is scouting', () => {
    const q = questSummary(files({ forkling: { dayOne: '2026-12-20', timezone: TZ } }), { ms: NOW })
    expect(q).toEqual({ day: 1, earnedUsd: 0, rentUsd: 23, ownUsd: 0, giftsUsd: 0, spentUsd: 0, capRaiseUsd: 0, trials: [], waiting: null, trying: 'scouting ways to earn' })
    expect(QuestSummary.parse(q)).toEqual(q)
  })
  it('no day before the fresh start', () => {
    expect(questSummary(files({ forkling: { timezone: TZ } }), { ms: NOW }).day).toBeNull()
  })
  it('$31 earned, a gift and a spend: the rent is covered, $8 of its own, gifts apart', () => {
    const q = questSummary(files({ credits: [credit(31, 'earned'), credit(5, 'gift'), credit(0.5, 'spent'), credit(9, 'earned', '2026-11-20T10:00:00+01:00')] }), { ms: NOW })
    expect(q).toMatchObject({ earnedUsd: 31, rentUsd: 0, ownUsd: 7.5, giftsUsd: 5, spentUsd: 0.5, capRaiseUsd: 7.5 })
  })
  it('two running trials with their day and project, oldest first, and the trying line is their titles', () => {
    const q = questSummary(
      files({
        proposals: [
          prop('b-trial', 'kept', { trial: { startedOn: '2026-12-10', endsOn: '2027-01-09' } }),
          prop('a-trial', 'trial', { trial: { startedOn: '2026-12-05', endsOn: '2027-01-04' } }),
          prop('waits', 'waiting'),
          prop('gone', 'dropped', { trial: { startedOn: '2026-11-01', endsOn: '2026-12-01' } }),
        ],
        projects: [{ id: 'tide-clock', proposal: 'a-trial' }, { id: 'other', proposal: null }],
      }),
      { ms: NOW },
    )
    expect(q.trials).toEqual([
      { id: 'a-trial', title: 'Try a-trial', measure: 'Measure of a-trial.', day: 16, project: 'tide-clock' },
      { id: 'b-trial', title: 'Try b-trial', measure: 'Measure of b-trial.', day: 11, project: null },
    ])
    expect(q.waiting).toEqual({ id: 'waits', title: 'Try waits' })
    expect(q.trying).toBe('Try a-trial; Try b-trial')
  })
  it('with no trial, the waiting proposal; else the plain line of the step in progress', () => {
    expect(questSummary(files({ proposals: [prop('waits', 'waiting')] }), { ms: NOW }).trying).toBe('waiting for Roman: Try waits')
    const goals = { today: { date: '2026-12-20', reason: 'A day.', steps: [{ verb: 'wander', targetId: 'x', reason: 'Why.', minutes: 30, plain: 'reading about jams' }] }, now: { index: 0, startedAt: '2026-12-20T11:50:00+01:00', until: '2026-12-20T12:20:00+01:00' } }
    expect(questSummary(files({ goals }), { ms: NOW }).trying).toBe('reading about jams')
  })
})
