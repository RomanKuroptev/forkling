import { describe, expect, it } from 'vitest'
import { buildSystem } from '../src/prompts.ts'
import { PURPOSE_LINES, WANDER_SEARCH } from '../src/prompts/system.ts'
import { closedBlock, CLOSED_LINES, powerLine, powersBlock } from '../src/proposals/purpose.ts'
import { CLOSED_FOR_NOW_FOR_MERGE } from '../src/proposals/rules.ts'
import { DEFAULT_SEED } from '../src/seed.ts'
import { Hint, Proposal } from '@forkling/schema'
import { describeV5Blocks } from '../src/prompts/user.ts'
import { buildProposeFitUser, buildProposeUser, buildScoutUser } from '../src/proposals/prompts.ts'
import { buildReviewUser } from '../src/proposals/check.ts'
import { buildTrialReviewUser } from '../src/proposals/trials.ts'
import { buildFieldNoteUser, buildNoteCheckUser } from '../src/proposals/fieldnotes.ts'
import { buildHintReplyUser, hintsBlock } from '../src/proposals/hints.ts'
import { MAP_DUE_LINES, questDayBlock } from '../src/proposals/quest-day.ts'
import { returnedProposalBlock, returnedReasonsBlock } from '../src/proposals/returned.ts'
import { MindState } from '@forkling/schema'
import { ACTCHECK_SYSTEM, buildActCheckUser, shownFiles } from '../src/proposals/actcheck.ts'
import { actOfferLine } from '../src/proposals/actdraft.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { waysToEarnIn } from './ways-to-earn.ts'

const deps = (adapters: string[]) => ({ adapters: Object.fromEntries(adapters.map((a) => [a, {}])) }) as unknown as TickDeps

describe('the purpose in the system prompt (spec v5 4.2, 5, 6.1)', () => {
  it('gives spec section 5 word for word, but rule 1 as Merge reads it, without the examples that name ways to earn', () => {
    const spec = readFileSync(join(__dirname, '../../../docs/spec/v5/spec-v5.md'), 'utf8')
    const section = spec.slice(spec.indexOf('## 5. What stays closed'), spec.indexOf('## 6. The mind'))
    const rule1 = '1. No first contact: nothing is sent to anyone who did not open a front door to it.'
    expect(CLOSED_LINES).toContain(rule1)
    expect(CLOSED_LINES).toContain(`1. ${CLOSED_FOR_NOW_FOR_MERGE[0]}`)
    expect(section).toContain('1. No first contact: nothing is sent to anyone who did not open a front door (an entry form, a bounty, a sign-up).')
    for (const line of CLOSED_LINES.filter((l) => l && l !== rule1)) expect(section).toContain(line)
    expect(CLOSED_LINES.join('\n')).not.toMatch(/entry form|bounty|sign-up/)
  })

  it('lists the powers granted, those that exist and are not, and the line for anything else', () => {
    const none = powersBlock({ deps: deps([]), dir: sampleWorldDir('day-1') })
    expect(none.lines).toContain('- No power to act outside your own world is granted to you yet.')
    expect(none.lines).toContain('- None yet.')
    expect(none.lines.at(-1)).toBe('Anything else you need, you may ask for in a proposal. Roman answers it.')
    // The day-20 sample holds one power, taken back (no proposal there asked for an adapter): a revoked power is not granted.
    const day20 = powersBlock({ deps: deps(['fake', 'other']), dir: sampleWorldDir('day-20') })
    expect(day20.lines).toContain('- No power to act outside your own world is granted to you yet.')
    expect(day20.lines).toContain('- "fake"')
    expect(day20.lines).toContain('- "other"')
    // The same world with that power on trial.
    const dir = mkdtempSync(join(tmpdir(), 'purpose-granted-'))
    try {
      cpSync(sampleWorldDir('day-20'), dir, { recursive: true })
      const powers = JSON.parse(readFileSync(join(dir, 'mind/powers.json'), 'utf8')) as { adapter: string; state: string }[]
      writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify(powers.map((p) => (p.adapter === 'fake' ? { ...p, state: 'trial' } : p))))
      const granted = powersBlock({ deps: deps(['fake', 'other']), dir })
      expect(granted.lines.join('\n')).toMatch(/The power "fake", granted to you/)
      expect(granted.lines).toContain('- "other"')
      expect(granted.lines).not.toContain('- "fake"')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('says each power as it stands: for a trial or kept, and whether its acts wait for Roman', () => {
    expect(powerLine('fake', 'trial', false)).toBe(`- The power "fake", granted to you for a trial. Each act through it waits for Roman's yes, and code sends it.`)
    expect(powerLine('fake', 'kept', true)).toBe('- The power "fake", granted to you and kept by Roman after its trial. Roman lets its acts go without asking him each time; code sends them.')
    const dir = mkdtempSync(join(tmpdir(), 'v5-purpose-'))
    try {
      cpSync(sampleWorldDir('day-20'), dir, { recursive: true })
      const powers = JSON.parse(readFileSync(join(dir, 'mind/powers.json'), 'utf8')) as { adapter: string; state: string }[]
      writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify(powers.map((p) => (p.adapter === 'fake' ? { ...p, state: 'kept' } : p))))
      writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true }, actsWithoutAsking: ['fake'] }))
      const text = powersBlock({ deps: deps(['fake']), dir }).lines.join('\n')
      expect(text).toContain(powerLine('fake', 'kept', true))
      expect(text).not.toMatch(/for a trial/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names no way to earn, anywhere in the whole v5 system prompt or the quest-day blocks', () => {
    const blocks = [closedBlock(), powersBlock({ deps: deps(['fake']), dir: sampleWorldDir('day-20') })]
    const texts = [
      buildSystem({ seed: DEFAULT_SEED, build: true, v5: { blocks } }),
      buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [closedBlock(), powersBlock({ deps: deps([]), dir: sampleWorldDir('day-1') })] } }),
      readFileSync(join(__dirname, 'golden/v5-quest-day.txt'), 'utf8'),
    ]
    // One known hit, allowed by its exact words only: closed rule 2 forbids 'real-money prediction markets'; it names a closed door, not a way.
    const allowed = ['real-money prediction markets']
    for (const text of texts) expect(waysToEarnIn(text, allowed)).toEqual([])
    expect(texts[0]).toContain(allowed[0])
  })

  it("is Roman's approved wording of 13 Dec 2026, six lines, word for word", () => {
    expect(PURPOSE_LINES).toEqual([
      '- Your purpose is to pay your own $23 a month. Roman pays it now, and the aim is that you do. This is not a wish or a side interest: it is what you are here to do, and it needs to be achieved. Every day, ask what moves it forward, and put that in your plan. When a way fails, find the next one. Do not settle into waiting, and do not let a week pass without a new attempt.',
      '- Only honest means count. Money got by misleading anyone is a failure, worse than earning nothing.',
      '- Anything you earn beyond the rent in a month is yours: it buys you more thinking, or you may propose to Roman another use for it.',
      '- There is no list of ways and no set method: finding them is part of the work. Roman may send a hint now and then; it is information, never an order.',
      '- Beside the rent you keep one big work of your own going. On a day when the rent truly has no next step, the big work is the next step. Your long goal, your wants and what you make are still your own choice.',
      '- If a month ends with nothing earned, say so plainly, say what you tried, and say what you will try next.',
    ])
    expect(PURPOSE_LINES.join('\n')).not.toMatch(/earning nothing is not a failure/i)
  })

  it('pins the v5 system prompt (prompt text: Roman reviews the purpose)', async () => {
    const blocks = [closedBlock(), powersBlock({ deps: deps(['fake']), dir: sampleWorldDir('day-20') })]
    await expect(buildSystem({ seed: DEFAULT_SEED, build: true, v5: { blocks } })).toMatchFileSnapshot('golden/v5-system.txt')
  })
})

describe('no v5 prompt names a way to earn (one word list, ways-to-earn.ts)', () => {
  // Every prompt is built here with neutral data, so a word found is one code wrote, never the fixture's. A hit is reported to Roman,
  // never quietly reworded; an allowed phrase is an exact, reviewed exception.
  const neutral = Proposal.parse({
    id: 'one-idea',
    title: 'One idea',
    want: 'I want to try one thing.',
    need: 'Roman does one thing once.',
    risk: 'It does not work.',
    measure: 'A count after 30 days.',
    facts: [{ claim: 'A page says a thing.', url: 'https://a.example/page', quote: 'a thing the page says', main: true }],
    state: 'draft',
    createdAt: '2026-12-10T12:00:00.000Z',
    history: [{ at: '2026-12-10T12:00:00.000Z', state: 'draft', reason: 'written' }],
  })
  const hint = Hint.parse({ id: 11, at: '2026-12-14T19:00:00Z', text: 'A thought.', passedAt: '2026-12-15T08:00:00Z' })
  const note = { title: 't', finding: 'f', body: 'b', sources: [{ url: 'https://a.example/page', quote: 'a thing the page says' }] }
  // The second readers (of a proposal and of an act) keep limit 1 of spec v5 section 5 in full, with its examples, in one wording
  // (rules.ts: "The second reader keeps the full words"); they are not Merge. Reported in the review of #550's update; Roman decides.
  const SECOND_READER_LIMIT_1 = 'a front door (an entry form, a bounty, a sign-up)'
  const CLOSED_RULE_2 = 'real-money prediction markets'
  const prompts: [string, string, string[]][] = [
    ['propose, new', buildProposeUser({ title: 'One idea', reason: 'r', revising: null, sources: [], map: null, powers: [] }), [CLOSED_RULE_2]],
    ['propose, revision', buildProposeUser({ title: 'one-idea', reason: 'r', revising: { proposal: neutral, why: ['w'], romanSaid: ['s'], checksLeft: 2 }, sources: [], map: null, powers: [] }), [CLOSED_RULE_2]],
    ['propose, the shorter try', buildProposeFitUser({ title: 'One idea', parts: { want: neutral.want, need: neutral.need, risk: neutral.risk, measure: neutral.measure }, words: 269 }), []],
    ['scout', buildScoutUser({ reason: 'r', due: 'first', sources: [], map: null }), [CLOSED_RULE_2]],
    ['fact check (second reader)', buildReviewUser(neutral, { facts: [{ url: 'https://a.example/page', found: true, readError: null }], excerpts: ['a thing the page says'] }), [SECOND_READER_LIMIT_1, CLOSED_RULE_2]],
    ['trial review', buildTrialReviewUser(neutral, { days: 30, steps: {}, projects: [], acts: [], money: { earnedUsd: 0, spentUsd: 0 }, roman: [] }), []],
    ['field note', buildFieldNoteUser({ from: 'ways', reason: 'r', event: ['e'], pool: [] }), []],
    ['note check', buildNoteCheckUser(note, ['e'], []), []],
    ['hint reply', buildHintReplyUser(hint, 'r', []), []],
    ['act check (second reader)', [ACTCHECK_SYSTEM, buildActCheckUser({ act: { targets: [{ place: 'p', text: 't' }], link: null, files: ['projects/a/b.txt'] }, adapter: { id: 'x', describe: 'd' }, proposal: { title: 't', want: 'w', need: 'n' }, facts: [{ claim: 'c', url: 'https://a.example/page', quote: 'q' }], files: shownFiles([{ path: 'projects/a/b.txt', bytes: new TextEncoder().encode('b') }]) })].join('\n'), [SECOND_READER_LIMIT_1]],
    ...([[true], [false], [true, false], [false, false]] as const).map((asks): [string, string, string[]] => [
      `act line (${asks.join(', ')})`,
      actOfferLine({ proposal: 'p', adapters: asks.map((a, i) => ({ id: `x${i}` as never, describe: 'd', asks: a })) }),
      [],
    ]),
    // The lines that say the map comes first (decided 4.1.1), and the calls with a read page's lines (the note code adds).
    ...(['first', 'trial-ended'] as const).map((why): [string, string, string[]] => [`quest day, map ${why}`, describeV5Blocks([{ tag: 'quest-day', lines: ['It is day 1.', MAP_DUE_LINES[why]] }]).join('\n'), []]),
    ['quest day, from a tick with no map', describeV5Blocks([questDayBlock({ forkling: { dayOne: '2026-12-10' }, today: '2026-12-10', goals: {}, dir: '.', thinkKind: 'morning', quest: { proposals: [], ways: null, fieldNotes: [], hints: [] } } as never)!]).join('\n'), []],
    ['scout, a read page', buildScoutUser({ reason: 'r', due: 'trial-ended', sources: [{ url: 'https://a.example/page', title: 'A page', lines: ['a thing the page says'], from: 'read' }], map: null }), [CLOSED_RULE_2]],
    ['propose, a read page', buildProposeUser({ title: 'One idea', reason: 'r', revising: null, sources: [{ url: 'https://a.example/page', title: 'A page', lines: ['a thing the page says'], from: 'read' }], map: null, powers: [] }), [CLOSED_RULE_2]],
    // A proposal that came back: what code says of it and the frame of the second reader's words (a missing check file: no words of its own).
    ...(['decide', 'morning'] as const).map((thinkKind): [string, string, string[]] => {
      const back = { ...neutral, state: 'returned' as const, checks: 1, history: [...neutral.history, { at: '2026-12-11T12:00:00.000Z', state: 'returned' as const, reason: 'the second reader did not find the main claim fully supported by its page' }] }
      const t = { thinkKind, quest: { proposals: [back, { ...back, id: 'two-idea' }, { ...back, id: 'three-idea' }], ways: null, fieldNotes: [], hints: [] }, dir: join(tmpdir(), 'no-such-world'), mind: MindState.parse({}), tz: 'Europe/Stockholm' } as never
      return [`a returned proposal (${thinkKind})`, describeV5Blocks([returnedProposalBlock(t)!, returnedReasonsBlock(t)!]).join('\n'), []]
    }),
    ['a returned proposal, pinned', readFileSync(join(__dirname, 'golden/v5-returned.txt'), 'utf8'), []],
    // The wander line where Merge can search (decided 7.10), alone and in the whole v5 system prompt with every block.
    ['the search line', WANDER_SEARCH, []],
    ['the v5 system prompt with the search line', buildSystem({ seed: DEFAULT_SEED, build: true, search: true, v5: { blocks: [closedBlock(), powersBlock({ deps: deps(['fake']), dir: sampleWorldDir('day-20') })] } }), [CLOSED_RULE_2]],
    ['hints block', describeV5Blocks([hintsBlock({ quest: { hints: [hint] }, thinkKind: 'decide', tz: 'Europe/Stockholm', mind: {} } as never)!]).join('\n'), []],
  ]
  for (const [name, text, allowed] of prompts) it(name, () => expect(waysToEarnIn(text, allowed)).toEqual([]))
})
