import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Forkling, Goals } from '@forkling/schema'
import { SAMPLE_WORLDS, sampleClock, sampleNow, sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * Each sample day's `now.json` is of that day and no other. The built pictures answer the server from it, so a line that leaked from
 * another day (day 1 once thought about "the jam rules", a week before any jam was on its map) ends up in front of Roman as if the
 * site had invented it.
 */
describe('each sample world has its own now.json', () => {
  const json = (name: (typeof SAMPLE_WORLDS)[number], rel: string) => JSON.parse(readFileSync(join(sampleWorldDir(name), rel), 'utf8')) as unknown

  it.each(SAMPLE_WORLDS)('%s: the step, the plain line and the time are the ones in its world', (name) => {
    const now = sampleNow(name)
    const forkling = Forkling.parse(json(name, 'forkling.json'))
    const goals = Goals.parse(json(name, 'mind/goals.json'))
    const step = goals.today!.steps[goals.now!.index]!
    expect(now.updatedAt).toBe(sampleClock(name))
    expect(now.asleep).toBe(forkling.asleep)
    expect(now.plain).toBe(step.plain)
    expect(now.plain).toBe(forkling.intention.plain)
    expect(now.step).toMatchObject({ verb: step.verb, target: step.targetId, reason: step.reason, until: goals.now!.until })
  })

  it('no two days share a thought', () => {
    const thoughts = SAMPLE_WORLDS.map((n) => sampleNow(n).thought)
    expect(new Set(thoughts).size).toBe(SAMPLE_WORLDS.length)
  })

  it('day 1 says nothing of what comes later: no jam, no shop, no trial', () => {
    const now = sampleNow('day-1')
    const said = [now.thought, now.plain, now.step?.target, now.step?.reason, now.quest?.trying].join(' ')
    expect(said).not.toMatch(/jam|shop|puzzle|trial|atlas|tide/i)
    expect(now.plain).toBe('searching for ways to earn')
  })

  it('day 20 thinks about what it is doing: the tide atlas, not the jam', () => {
    const now = sampleNow('day-20')
    expect(now.step?.target).toBe('tide-atlas')
    expect(now.thought).not.toMatch(/jam/i)
  })
})
