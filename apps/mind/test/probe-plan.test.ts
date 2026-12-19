import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { PRICES } from '@forkling/sim'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { count, editFor, keptPlan, PHASE2_VARIANTS, pendingProposal, planningOnly, prepareWorld, sketchLimit, VARIANTS, type Answer, type Sample } from '../src/probe-plan.ts'

/** The points probe (19 December 2026): only planning calls reach the model, variants change only the copy, and the counts are right. */

const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }
const fake = (plan: unknown): LlmClient & { asked: string[] } => {
  const asked: string[] = []
  return {
    asked,
    complete: async (r: LlmRequest) => {
      asked.push(r.kind)
      return { parsed: { plan } as never, usage, stopReason: 'end_turn' }
    },
    submitBatch: async () => 'b',
    fetchBatch: async () => ({ state: 'running' }) as never,
    cancelBatch: async () => undefined,
  }
}
const request = (kind: string): LlmRequest => ({ kind: kind as never, model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: z.unknown() })

describe('planningOnly', () => {
  it('sends a decide or morning call and records its plan', async () => {
    const real = fake([{ verb: 'build', target: 'tower', size: null, query: null, reason: 'x' }])
    const answers: Answer[] = []
    const client = planningOnly(real, answers, () => 0.01)
    await client.complete(request('decide'))
    await client.complete(request('morning'))
    expect(real.asked).toEqual(['decide', 'morning'])
    expect(answers).toHaveLength(2)
    expect(answers[0]!.plan).toEqual([{ verb: 'build', targetId: 'tower', size: undefined, query: undefined }])
    expect(answers[0]!.usd).toBe(0.01)
  })

  it('refuses every other call without reaching the model', async () => {
    const real = fake([])
    const client = planningOnly(real, [], () => 0)
    for (const kind of ['sketch', 'reflection', 'scout', 'propose', 'thought', 'read']) await expect(client.complete(request(kind))).rejects.toThrow(/only planning calls/)
    expect(real.asked).toEqual([])
    await expect(client.submitBatch(request('sleep'))).rejects.toThrow()
  })
})

describe('prepareWorld', () => {
  const snapshot = () => {
    const dir = mkdtempSync(join(tmpdir(), 'probe-snap-'))
    mkdirSync(join(dir, 'mind'), { recursive: true })
    mkdirSync(join(dir, 'brain'), { recursive: true })
    writeFileSync(join(dir, 'mind/state.json'), JSON.stringify({ allowance: { points: 510, day: '2026-12-19' }, points: { date: '2026-12-19', list: [{ title: 'Brainfuck', url: 'https://esolangs.org/wiki/Brainfuck' }] } }))
    writeFileSync(join(dir, 'brain/budget-journal.jsonl'), '{"old":true}\n')
    return dir
  }
  const state = (dir: string) => JSON.parse(readFileSync(join(dir, 'mind/state.json'), 'utf8'))

  it('leaves the world as it is for today', () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'probe-')), 'w')
    prepareWorld(snapshot(), VARIANTS.find((v) => v.id === 'A')!, dest)
    expect(state(dest).points.list).toHaveLength(1)
    expect(state(dest).allowance.points).toBe(510)
    expect(state(dest).prices).toBeUndefined()
    expect(readFileSync(join(dest, 'brain/budget-journal.jsonl'), 'utf8')).toBe('')
  })

  it('empties the starting points, sets prices and points in hand for the other variants', () => {
    const snap = snapshot()
    const c = join(mkdtempSync(join(tmpdir(), 'probe-')), 'w')
    prepareWorld(snap, VARIANTS.find((v) => v.id === 'C')!, c)
    expect(state(c).points.list).toEqual([])
    expect(state(c).prices.sketch).toBe(100)
    expect(state(c).prices.propose).toBe(PRICES.propose)
    const e = join(mkdtempSync(join(tmpdir(), 'probe-')), 'w')
    prepareWorld(snap, VARIANTS.find((v) => v.id === 'E')!, e)
    expect(state(e).allowance.points).toBe(1500)
    const d = join(mkdtempSync(join(tmpdir(), 'probe-')), 'w')
    prepareWorld(snap, VARIANTS.find((v) => v.id === 'D')!, d)
    expect(Object.values(state(d).prices).every((p) => p === 1)).toBe(true)
    expect(state(d).allowance.points).toBe(1500)
    // The snapshot itself is never changed.
    expect(state(snap).points.list).toHaveLength(1)
  })
})

describe('keptPlan and count', () => {
  const plan = [
    { verb: 'wander', targetId: 'how do small games earn', query: 'how do small games earn' },
    { verb: 'build', targetId: 'glass-tower' },
    { verb: 'propose', targetId: 'ways' },
    { verb: 'propose', targetId: 'Tip jar on itch' },
    { verb: 'tinker', targetId: 'lamp', size: 'sketch' },
    { verb: 'rest' },
  ]
  it('knows whether the goals file holds the plan', () => {
    expect(keptPlan(JSON.stringify({ today: { steps: plan.map((s) => ({ ...s, reason: 'r' })) } }), plan)).toBe(true)
    expect(keptPlan(JSON.stringify({ today: { steps: plan.slice(1) } }), plan)).toBe(false)
  })

  it('counts what kept plans chose and why plans were turned down', () => {
    const samples: Sample[] = [
      { variant: 'A', moment: 'm', answers: [], turnedDown: ['step 2: a build session needs 300 points in hand to start, and you would have 200'], kept: plan, usd: 0.02, notes: [] },
      { variant: 'A', moment: 'm', answers: [], turnedDown: [], kept: null, usd: 0.01, notes: [] },
    ]
    const c = count(samples)
    expect(c).toMatchObject({ samples: 2, kept: 1, firstTryTurnedDown: 1, builds: 1, proposals: 1, maps: 1, sketches: 1, wanders: 1, searches: 1, rests: 1, withBuild: 1, withProposal: 1, withSketch: 1 })
    expect(c.usd).toBeCloseTo(0.03)
    expect(c.pointsPlanned).toBe(PRICES.trip + PRICES.propose + PRICES.proposeMap + PRICES.sketch)
    expect(c.reasons).toEqual({ 'a build session needs N points in hand to start, and you would have N': 1 })
  })
})

describe('phase 2 variants', () => {
  const req = (kind: string, system: string, user: string): LlmRequest => ({ ...request(kind), system, user })
  const v = (id: string) => PHASE2_VARIANTS.find((x) => x.id === id)!

  it('applies the wording and fails loudly when the system text has moved', () => {
    const edit = editFor(v('P'), null)
    const out = edit(req('decide', 'x One new or revised proposal a day, one waiting for Roman at a time y', 'and no proposal of yours is with Roman or on its way to him.'))
    expect(out.system).toContain('The target "ways" only redraws your map')
    expect(out.user).toContain('the target "ways" only redraws the map')
    expect(() => edit(req('decide', 'nothing here', ''))).toThrow(/system text has no/)
  })

  it('tells a decide call, never a morning call, of a proposal still to come', () => {
    const edit = editFor(v('K'), 'Tip jar')
    expect(edit(req('decide', '', 'u')).user).toContain('Your plan still has the proposal "Tip jar" to come.')
    expect(edit(req('morning', '', 'u')).user).toBe('u')
    expect(editFor(v('K'), null)(req('decide', '', 'u')).user).toBe('u')
  })

  it('reads the proposal still to come, after the step in progress', () => {
    const dir = mkdtempSync(join(tmpdir(), 'probe-goals-'))
    mkdirSync(join(dir, 'mind'))
    const steps = [{ verb: 'propose', targetId: 'Done one' }, { verb: 'build', targetId: 'x' }, { verb: 'propose', targetId: 'ways' }, { verb: 'propose', targetId: 'Tip jar' }]
    writeFileSync(join(dir, 'mind/goals.json'), JSON.stringify({ today: { steps }, now: { index: 1 } }))
    expect(pendingProposal(dir)).toBe('Tip jar')
    writeFileSync(join(dir, 'mind/goals.json'), JSON.stringify({ today: { steps: steps.slice(0, 3) }, now: { index: 1 } }))
    expect(pendingProposal(dir)).toBeNull()
  })

  it('counts sketches made today with those planned', () => {
    const check = sketchLimit(1)
    const t = { today: '2026-12-19', mind: { sketches: { date: '2026-12-19', count: 1 } } } as never
    const sketch = { verb: 'tinker', size: 'sketch', reason: 'r', minutes: 30 } as never
    expect(check([sketch], t)).toHaveLength(1)
    expect(check([], t)).toEqual([])
    expect(check([sketch], { today: '2026-12-19', mind: { sketches: { date: '2026-12-18', count: 3 } } } as never)).toEqual([])
  })
})
