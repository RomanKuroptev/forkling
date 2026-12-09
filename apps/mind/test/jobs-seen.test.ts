import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BudgetLedger, MindState } from '@forkling/schema'
import type { Tick } from '../src/tick/context.ts'
import { settleJobs } from '../src/tick/jobs.ts'

/** A result file stays in mind/builds/ for good, and `mind.jobs.seen` keeps only the last 100 ids: a result must be booked once, not again every tick after the 100th. */

const T0 = Date.parse('2026-11-01T00:00:00Z')
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jobs-seen-'))
  mkdirSync(join(dir, 'mind/builds'), { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const call = (at: string) => ({ at, kind: 'tinker', model: 'claude-sonnet-5-5', input: 1000, cacheRead: 0, cacheWrite: 0, output: 100, usd: 0.01 })
const addResult = (n: number, atMs = T0 + n * 60_000) => {
  const id = `job-${String(n).padStart(4, '0')}`
  const at = new Date(atMs).toISOString()
  writeFileSync(join(dir, `mind/builds/${id}.result.json`), JSON.stringify({ id, kind: 'tinker', status: 'failed', reason: 'it broke', calls: [call(at)], at }))
  return id
}

function tick(mind = MindState.parse({})) {
  const t = {
    dir,
    mind,
    nowIso: '2026-12-01T00:00:00Z',
    budget: BudgetLedger.parse({ month: '2026-12' }),
    calls: [] as unknown[],
    parts: [] as string[],
    moodEvents: [] as string[],
    remember: [] as unknown[],
    wants: [],
  } as unknown as Tick
  return t
}
/** One tick of the loop: it takes what is new, and the decide call that follows clears `pending`. */
function settle(t: Tick): { calls: number; mood: number; pushed: string[] } {
  const calls = t.calls.length
  const mood = t.moodEvents.length
  const before = new Set(t.mind.jobs?.pending.map((p) => p.id))
  settleJobs(t)
  const pushed = (t.mind.jobs?.pending ?? []).map((p) => p.id).filter((id) => !before.has(id))
  if (t.mind.jobs) t.mind.jobs.pending = []
  return { calls: t.calls.length - calls, mood: t.moodEvents.length - mood, pushed }
}

describe('settleJobs past 100 results', () => {
  it('150 results over many ticks are each booked once and pushed to pending once', async () => {
    const t = tick()
    const pushedAll: string[] = []
    let booked = 0
    for (let tickNo = 0; tickNo < 15; tickNo++) {
      for (let i = 0; i < 10; i++) addResult(tickNo * 10 + i)
      const r = settle(t)
      booked += r.calls
      pushedAll.push(...r.pushed)
    }
    // Ticks with nothing new, as many as you like: nothing is booked or pushed again.
    for (let i = 0; i < 20; i++) {
      const r = settle(t)
      expect(r).toEqual({ calls: 0, mood: 0, pushed: [] })
    }
    expect(booked).toBe(150)
    expect(t.calls).toHaveLength(150)
    expect(t.budget.spentUsd).toBeCloseTo(1.5, 6)
    expect(pushedAll).toHaveLength(150)
    expect(new Set(pushedAll).size).toBe(150)
    expect(t.mind.jobs!.seen).toHaveLength(100)
    expect(t.mind.jobs!.seenUntil).toBe(new Date(T0 + 49 * 60_000).toISOString())
  })

  it('a state from before the watermark (32 seen, no seenUntil) behaves as it did', () => {
    const ids = Array.from({ length: 32 }, (_, n) => addResult(n))
    const t = tick(MindState.parse({ jobs: { seen: ids, pending: [] } }))
    expect(t.mind.jobs).not.toHaveProperty('seenUntil')
    for (let n = 32; n < 35; n++) addResult(n)
    expect(settle(t)).toMatchObject({ calls: 3, mood: 3 })
    expect(t.mind.jobs!.seen).toHaveLength(35)
    expect(t.mind.jobs).not.toHaveProperty('seenUntil')
    expect(settle(t)).toEqual({ calls: 0, mood: 0, pushed: [] })
  })

  it('a state already at 100 seen with older results on disk gets its watermark at the first cut, and nothing old comes back', () => {
    const ids = Array.from({ length: 101 }, (_, n) => addResult(n))
    const t = tick(MindState.parse({ jobs: { seen: ids.slice(1), pending: [] } }))
    // job-0000 fell out of `seen` before the watermark existed: it is seen again here, once, and then never.
    const first = settle(t)
    expect(first.calls).toBe(1)
    expect(settle(t)).toEqual({ calls: 0, mood: 0, pushed: [] })
    expect(settle(t)).toEqual({ calls: 0, mood: 0, pushed: [] })
  })

  it('two results with the same time at the cut are neither lost nor booked twice', () => {
    // Results 0 and 1 share a time; 101 results make one id fall out of `seen`.
    addResult(0, T0)
    addResult(1, T0)
    for (let n = 2; n < 101; n++) addResult(n)
    const t = tick()
    const r1 = settle(t)
    expect(r1.calls).toBe(101)
    for (let i = 0; i < 5; i++) expect(settle(t)).toEqual({ calls: 0, mood: 0, pushed: [] })
    // And a result that arrives later is still taken.
    addResult(500)
    expect(settle(t).calls).toBe(1)
    expect(settle(t).calls).toBe(0)
  })
})
