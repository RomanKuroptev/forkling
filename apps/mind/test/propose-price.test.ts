import { describe, expect, it } from 'vitest'
import { MindState } from '@forkling/schema'
import { PRICES } from '@forkling/sim'
import { buildSystem } from '../src/prompts.ts'
import { DEFAULT_SEED } from '../src/seed.ts'
import type { Tick } from '../src/tick/context.ts'
import { startStep } from '../src/tick/plan.ts'

/**
 * A map revision has its own price (Roman, 14 December 2026): 50 points, a proposal 160. In the 7-day run with real models half of
 * Merge's points went on six propose steps and it stopped making things; a map is one scout call of about $0.046, not the $0.16 that
 * 160 assumes. The number Merge is told (the verb line) is the number the plan check sums and the number the step takes.
 */

const proposeOf = (system: string) => system.split('\n').find((l) => l.startsWith('- propose:'))!
const v5 = (prices?: typeof PRICES) => buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [] }, ...(prices ? { prices } : {}) })

describe('the propose line says both prices', () => {
  it('in the house style, at the starting prices', () => {
    expect(proposeOf(v5())).toMatch(/ 30 to 60 minutes\. Costs 160 points; a revision of your map costs 50\.$/)
  })
  it('at the prices in force after a Sunday', () => {
    expect(proposeOf(v5({ ...PRICES, propose: 120, proposeMap: 46 }))).toMatch(/\. Costs 120 points; a revision of your map costs 46\.$/)
  })
  it('changes nothing else in the v5 prompt, and nothing with v5 off', () => {
    const line = proposeOf(v5())
    const before = line.replace('Costs 160 points; a revision of your map costs 50.', 'Costs 160 points.')
    expect(v5().split('\n').filter((l) => l !== line)).toEqual(v5().replace(line, before).split('\n').filter((l) => l !== before))
    const off = buildSystem({ seed: DEFAULT_SEED })
    expect(off).not.toMatch(/propose|your map/)
    expect(buildSystem({ seed: DEFAULT_SEED, prices: { ...PRICES, proposeMap: 46 } })).toBe(off)
  })
})

describe('a propose step takes the price it was told', () => {
  function started(step: Record<string, unknown>, prices?: Record<string, number>, proposals?: { id: string; title: string; state: string }[]): number {
    const nowIso = '2026-12-14T09:00:00Z'
    const t = {
      nowIso,
      nowMs: Date.parse(nowIso),
      dir: '.',
      forkling: { seed: 7 },
      pack: { mindPoses: {} },
      goals: { today: { steps: [{ reason: 'My map is due.', minutes: 30, ...step }] } },
      mind: MindState.parse({ allowance: { points: 300, day: '2026-12-14' }, ...(prices ? { prices } : {}) }),
      newJobs: [],
      remember: [],
      justNow: [],
      notes: [],
      steps: [],
      parts: [],
      ...(proposals ? { quest: { proposals } } : {}),
    } as unknown as Tick
    startStep(t, 0)
    return 300 - t.mind.allowance!.points
  }
  const stored = { fullWork: 150, expand: 50, trip: 3, tend: 2, sketch: 30, revisit: 1, reply: 0, rest: 0 }

  it('50 for the map, 160 for a proposal', () => {
    expect(started({ verb: 'propose', targetId: 'ways' })).toBe(50)
    expect(started({ verb: 'propose', targetId: 'Sell small prints' })).toBe(160)
    expect(started({ verb: 'propose', targetId: 'small-prints' })).toBe(160)
  })
  it('the prices in force, and the starting 50 where a stored table has none', () => {
    expect(started({ verb: 'propose', targetId: 'ways' }, { ...stored, propose: 120, proposeMap: 46 })).toBe(46)
    expect(started({ verb: 'propose', targetId: 'ways' }, { ...stored, propose: 120 })).toBe(50)
    expect(started({ verb: 'propose', targetId: 'Sell small prints' }, { ...stored, propose: 120, proposeMap: 46 })).toBe(120)
  })
  it('nothing for ending a trial early, by id or by title (decided 17.47); a proposal that is not on trial costs its price', () => {
    const trial = (state: string) => [{ id: 'small-prints', title: 'Sell small prints', state }]
    for (const state of ['trial', 'review', 'kept']) {
      expect(started({ verb: 'propose', targetId: 'small-prints' }, undefined, trial(state)), state).toBe(0)
      expect(started({ verb: 'propose', targetId: 'sell SMALL prints' }, undefined, trial(state)), state).toBe(0)
    }
    expect(started({ verb: 'propose', targetId: 'small-prints' }, undefined, trial('returned'))).toBe(160)
    expect(started({ verb: 'propose', targetId: 'Another way' }, undefined, trial('trial'))).toBe(160)
    expect(started({ verb: 'propose', targetId: 'ways' }, undefined, trial('trial'))).toBe(50)
  })
  it('no other step is priced as a map, whatever its target', () => {
    expect(started({ verb: 'wander', targetId: 'ways' })).toBe(3)
  })
})
