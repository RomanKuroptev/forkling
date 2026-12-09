import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Goals } from '@forkling/schema'
import { buildNow } from '../src/tick/now.ts'
import type { Tick } from '../src/tick/context.ts'

const templates = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const AWAKE = Date.parse('2026-11-12T09:00:00Z')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'now-v5-'))
  copyFileSync(join(templates, 'forkling.json'), join(dir, 'forkling.json'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const goals = Goals.parse({
  today: { date: '2026-11-12', reason: 'x', steps: [{ verb: 'rest', reason: 'A reason.', minutes: 30, plain: 'resting a little' }] },
  now: { index: 0, startedAt: '2026-11-12T09:00:00.000Z', until: '2026-11-12T09:30:00.000Z' },
})

/** The part of a Tick that `buildNow` reads. */
function nowWith(v5: boolean, over: Record<string, unknown> = {}) {
  const t = {
    dir,
    nowMs: AWAKE,
    nowIso: new Date(AWAKE).toISOString(),
    asleep: false,
    goals,
    mind: { thought: null },
    mood: { value: 0, arousal: 0 },
    energy: 0.8,
    places: [],
    tz: 'Europe/Stockholm',
    credits: [],
    forkling: { dayOne: '2026-11-10' },
    config: { v5: { on: v5 } },
    ...over,
  } as unknown as Tick
  return buildNow(t)
}

describe('now.json under v5 (decided 8.2, 10.1)', () => {
  it('carries the plain line of the step in progress and the quest numbers from questSummary', () => {
    const now = nowWith(true)
    expect(now?.plain).toBe('resting a little')
    expect(now?.quest).toMatchObject({ day: 3, earnedUsd: 0, rentUsd: 23, trials: [], waiting: null, trying: 'resting a little' })
  })
  it('says null for a step with no plain line, and shows scouting for the trying line', () => {
    const bare = Goals.parse({ today: { date: '2026-11-12', reason: 'x', steps: [{ verb: 'rest', reason: 'A reason.', minutes: 30 }] }, now: goals.now })
    const now = nowWith(true, { goals: bare })
    expect(now.plain).toBeNull()
    expect(now.quest?.trying).toBe('scouting ways to earn')
  })
  it('has neither while v5 is off', () => {
    const now = nowWith(false)
    expect(now).not.toHaveProperty('plain')
    expect(now).not.toHaveProperty('quest')
  })
})
