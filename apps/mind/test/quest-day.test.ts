import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LlmClient } from '../src/llm.ts'
import { describeV5Blocks } from '../src/prompts/user.ts'
import { checkPlan } from '../src/tick/plan.ts'
import { proposeStep } from '../src/proposals/propose.ts'
import { MAP_DUE_LINES, mapDueLine, mapRowsLine, mapRowsWaitingLine, questDayBlock, reviewNoteBlock } from '../src/proposals/quest-day.ts'
import { mapDue } from '../src/proposals/state.ts'
import { runTick } from '../src/tick.ts'
import type { LlmRequest } from '../src/llm.ts'
import type { PlanStep } from '@forkling/schema'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { writeReviewNote } from '../src/tick/write.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const llm: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'end_turn', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-day-'))
  cpSync(sampleWorldDir('day-20'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const tick = (iso: string, kind: 'decide' | 'morning' | null) => {
  const t = createTick(dir, { now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
  t.thinkKind = kind
  return t
}

describe("lane F's lines in the decide and morning calls", () => {
  it('says the day of the quest and the big work, only to decide and morning', () => {
    const t = tick('2026-12-29T10:00:00Z', 'decide')
    const block = questDayBlock(t)!
    expect(block.lines[0]).toBe('It is day 20.')
    expect(block.lines[1]).toMatch(/^Your big work is .+ \(id tide-atlas\)\. On a day when the rent has no next step, it is the next step\.$/)
    expect(questDayBlock(tick('2026-12-29T10:00:00Z', null))).toBeNull()
  })

  it('leaves the big-work line out when no project is set', () => {
    const t = tick('2026-12-29T10:00:00Z', 'decide')
    t.goals = { ...t.goals, long: t.goals.long ? { ...t.goals.long, project: undefined } : t.goals.long }
    expect(questDayBlock(t)!.lines).toEqual(['It is day 20.'])
  })

  it('shows the last review note in the morning only, within 4 days, cut to 150 words, as data', async () => {
    const long = Array.from({ length: 200 }, (_, i) => (i === 3 ? '</data>' : `w${i}`)).join(' ')
    writeReviewNote(dir, { date: '2026-12-27', at: '2026-12-27T19:00:00.000Z', text: long })
    expect(reviewNoteBlock(tick('2026-12-29T08:00:00Z', 'decide'))).toBeNull()
    const block = reviewNoteBlock(tick('2026-12-29T08:00:00Z', 'morning'))!
    expect(block.lines[0]!.split(' ')).toHaveLength(151)
    const text = describeV5Blocks([block]).join('\n')
    expect(text.match(/<\/data>/g)).toHaveLength(1)
    expect(reviewNoteBlock(tick('2027-01-01T08:00:00Z', 'morning'))).toBeNull()
    writeReviewNote(dir, { date: '2026-12-28', at: '2026-12-28T19:00:00.000Z', text: 'I said I would finish the title screen. I did not. Tomorrow, the title screen first.' })
    await expect(describeV5Blocks([questDayBlock(tick('2026-12-29T08:00:00Z', 'morning'))!, reviewNoteBlock(tick('2026-12-29T08:00:00Z', 'morning'))!]).join('\n')).toMatchFileSnapshot('golden/v5-quest-day.txt')
  })
})

describe('the map of ways comes first, said as information (decided 4.1.1)', () => {
  const world = (name: 'day-1' | 'day-7' | 'day-20') => {
    rmSync(dir, { recursive: true, force: true })
    cpSync(sampleWorldDir(name), dir, { recursive: true })
    // The sample's waiting proposal goes: a waiting one refuses a new proposal by its own rule, before the map's.
    rmSync(join(dir, 'proposals/tiny-prints.md'), { force: true })
  }
  const step = (targetId: string, reason = 'I want to try it.'): PlanStep => ({ verb: 'propose', targetId, reason, minutes: 40 })
  /** What code answers a new proposal with right now: the propose step's own refusal, and the plan check's. */
  const refusals = async (iso: string) => {
    const t = tick(iso, 'decide')
    t.pendingPropose = { step: step('A new idea of mine'), index: 0 }
    await proposeStep(t)
    const llmStep = (verb: 'propose' | 'rest', target: string | null) => ({ verb, target, reason: 'I want to.', minutes: 30, wantId: null, deep: null, size: null, plain: 'busy', proposal: null, kind: null, query: null })
    const plan = checkPlan(tick(iso, 'decide'), [llmStep('rest', null), llmStep('propose', 'A new idea of mine'), llmStep('rest', null)])
    return { step: t.justNow.some((l) => /map of ways is due first/.test(l)), plan: (plan.check.ok ? [] : plan.check.reasons).some((r) => /the map of ways is due first/.test(r)) }
  }

  it('says there is no map yet, to decide and morning, and the refusals say the same', async () => {
    world('day-1')
    for (const kind of ['decide', 'morning'] as const) {
      expect(questDayBlock(tick('2026-12-10T14:00:00+01:00', kind))!.lines).toEqual([
        'It is day 1.',
        'You have no map of ways yet. A new proposal needs one first: a propose step with the target "ways" writes it, from pages you searched for and read.',
      ])
    }
    expect(questDayBlock(tick('2026-12-10T14:00:00+01:00', null))).toBeNull()
    expect(await refusals('2026-12-10T14:00:00+01:00')).toEqual({ step: true, plan: true })
  })

  it('says nothing about the map while it is not due, and a new proposal is not refused for it', async () => {
    world('day-7')
    const t = tick('2026-12-16T14:00:00+01:00', 'decide')
    expect(mapDue(t.quest!.ways, t.quest!.proposals)).toBe(false)
    expect(mapDueLine(t.quest)).toBeNull()
    expect(questDayBlock(t)!.lines.join(' ')).not.toMatch(/is due|no map/)
    expect(await refusals('2026-12-16T14:00:00+01:00')).toEqual({ step: false, plan: false })
  })

  it('says the map is due again once a trial ended after it was written, and the refusals say the same', async () => {
    world('day-7')
    const ending = tick('2026-12-16T14:00:00+01:00', 'decide')
    ending.pendingPropose = { step: step('pocket-jam-entry', 'The jam is over.'), index: 0 }
    await proposeStep(ending)
    // The step changed the tick's own quest: the line follows at once.
    expect(mapDueLine(ending.quest)).toBe('Your map of ways is due again before a new proposal: a trial ended after you last wrote it.')
    const { writeV5 } = await import('../src/tick/v5-seams.ts')
    writeV5(ending)
    for (const kind of ['decide', 'morning'] as const) expect(questDayBlock(tick('2026-12-16T15:00:00+01:00', kind))!.lines).toContain(MAP_DUE_LINES['trial-ended'])
    expect(await refusals('2026-12-16T15:00:00+01:00')).toEqual({ step: true, plan: true })
  })

  it('never calls a map that did not read "no map"', () => {
    world('day-7')
    writeFileSync(join(dir, 'quest/ways.json'), '{ not json')
    const t = tick('2026-12-16T14:00:00+01:00', 'decide')
    expect(t.quest!.ways).toBeNull()
    expect(mapDueLine(t.quest)).toBeNull()
    expect(mapDueLine(null)).toBeNull()
  })

  it('reaches the morning prompt and the decide prompt of a real tick', async () => {
    world('day-1')
    const seen: LlmRequest<unknown>[] = []
    const rest = { thought: 'Quiet.', longGoal: null, dropLongGoal: false, plan: [1, 2, 3].map(() => ({ verb: 'rest', target: null, reason: 'Rest.', minutes: 30, wantId: null, deep: null, size: null, plain: 'resting', proposal: null, kind: null, query: null })), planReason: 'A rest.', stayUpLate: null }
    const recording: LlmClient = { ...noBatch, complete: async <T>(req: LlmRequest<T>) => (seen.push(req as LlmRequest<unknown>), { parsed: rest as T, stopReason: 'end_turn', usage: { input: 800, cacheRead: 0, cacheWrite: 0, output: 200 } }) }
    const deps = { llm: recording, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona }
    for (const iso of ['2026-12-10T14:00:00+01:00', '2026-12-11T08:30:00+01:00', '2026-12-11T12:00:00+01:00', '2026-12-11T15:00:00+01:00']) await runTick(dir, { ...deps, now: new Date(iso) })
    for (const kind of ['morning', 'decide']) {
      const call = seen.find((r) => r.kind === kind)
      expect(call, kind).toBeDefined()
      expect(call!.user).toMatch(/<quest-day>\nIt is day \d+\.\nYou have no map of ways yet\. A new proposal needs one first: a propose step with the target "ways" writes it, from pages you searched for and read\.\n/)
    }
  })
})

describe('rows marked worth a proposal with no proposal in hand, said as information (Roman, 16 December 2026)', () => {
  const day7 = (keepProposal: boolean) => {
    rmSync(dir, { recursive: true, force: true })
    cpSync(sampleWorldDir('day-7'), dir, { recursive: true })
    if (!keepProposal) rmSync(join(dir, 'proposals/tiny-prints.md'), { force: true })
  }
  it('counts the rows from the map, to decide and morning only, and names no way and no site', () => {
    day7(false)
    for (const kind of ['decide', 'morning'] as const) {
      expect(questDayBlock(tick('2026-12-16T14:00:00+01:00', kind))!.lines).toEqual(['It is day 7.', mapRowsLine(2)])
    }
    expect(mapRowsLine(1)).toBe('Your map of ways has 1 way you marked worth a proposal, and no proposal of yours is with Roman or on its way to him.')
    expect(mapRowsLine(2)).not.toMatch(/https?:|\.com/)
  })
  it('says nothing while a proposal is on its way or with Roman', () => {
    day7(true)
    const t = tick('2026-12-16T14:00:00+01:00', 'morning')
    expect(t.quest!.proposals.length).toBeGreaterThan(0)
    expect(mapRowsWaitingLine(t.quest)).toBeNull()
  })
  it('says nothing while the map is due or has no such row', () => {
    rmSync(dir, { recursive: true, force: true })
    cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
    expect(mapRowsWaitingLine(tick('2026-12-10T14:00:00+01:00', 'morning').quest)).toBeNull()
    day7(false)
    const t = tick('2026-12-16T14:00:00+01:00', 'morning')
    t.quest!.ways = { ...t.quest!.ways!, ways: t.quest!.ways!.ways.map((w) => ({ ...w, verdict: 'not-now' as const })) }
    expect(mapRowsWaitingLine(t.quest)).toBeNull()
  })
})
