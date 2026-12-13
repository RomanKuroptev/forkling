import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { BudgetLedger, TickLine, type BudgetCall } from '@forkling/schema'
import { BUDGET_JOURNAL, costUsd } from '../src/budget.ts'
import type { LlmClient } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import type { Tick } from '../src/tick/context.ts'
import { settleJobs } from '../src/tick/jobs.ts'
import { writeWorld } from '../src/tick/write.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * The budget journal wired into the real tick (lane C's nine rules, lane B's wiring): a crash at any point between a paid call and
 * the end of the tick never counts less than was spent, and a full disk on an append closes the guard for the rest of the tick.
 * A "crash" is the tick stopping at that point: nothing after it runs, and the next tick starts from what is on disk.
 */

// Faults on demand: a full disk on the next journal append (half a line, then no progress), a throw instead of one file write, and a
// prune that never runs (the process died between the budget write and the prune).
const faults = vi.hoisted(() => ({ fullDisk: false, step: 0, throwOnWrite: null as string | null, skipPrune: false }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const writeSync = ((fd: number, buf: Buffer, offset: number, length: number) => {
    if (!faults.fullDisk) return real.writeSync(fd, buf, offset, length)
    if (faults.step++ === 0) return real.writeSync(fd, buf, offset, Math.max(1, Math.floor(length / 2)))
    return 0
  }) as typeof real.writeSync
  const writeFileSync = ((path: Parameters<typeof real.writeFileSync>[0], ...rest: unknown[]) => {
    if (faults.throwOnWrite && String(path).replace(/\\/g, '/').endsWith(faults.throwOnWrite)) throw new Error(`crash before ${faults.throwOnWrite}`)
    return (real.writeFileSync as (...a: unknown[]) => void)(path, ...rest)
  }) as typeof real.writeFileSync
  return { ...real, default: { ...real, writeSync, writeFileSync }, writeSync, writeFileSync }
})
vi.mock('../src/budget.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/budget.ts')>()
  return { ...real, pruneBudgetJournal: (dir: string) => (faults.skipPrune ? undefined : real.pruneBudgetJournal(dir)) }
})

const cat = loadSpecies('cat')
const MODEL = 'claude-haiku-5-5' as const
const USAGE = { input: 3000, cacheRead: 0, cacheWrite: 0, output: 500 }
const CALL_USD = costUsd(MODEL, USAGE)
const llm: LlmClient = { ...noBatch, complete: async <T,>() => ({ parsed: {} as T, stopReason: 'end_turn' as const, usage: USAGE }) }

let dir: string
beforeEach(() => {
  faults.fullDisk = false
  faults.step = 0
  faults.throwOnWrite = null
  faults.skipPrune = false
  dir = mkdtempSync(join(tmpdir(), 'v5-journal-tick-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const tickAt = (iso: string) => createTick(dir, { now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
const spentOnDisk = () => BudgetLedger.parse(JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8'))).spentUsd
const journalExists = () => existsSync(join(dir, BUDGET_JOURNAL))
const paidCall = (t: Tick) => t.ask('thought', MODEL, 'a thought', z.object({}), 600)
const setV5 = (on: boolean) => writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on } }))

/** Every point a crash can come between a paid call and the end of the tick. */
const CRASH_POINTS = ['after the call', 'before brain/budget.json', 'before mind/state.json', 'before the prune', 'none'] as const

describe('the budget journal in the real tick', () => {
  it.each(CRASH_POINTS)('a crash %s never counts less than was spent, and never counts it twice', async (point) => {
    setV5(true)
    const start = tickAt('2026-12-16T13:00:00Z').budget.spentUsd
    const t = tickAt('2026-12-16T13:00:00Z')
    expect(t.budgetJournal).toEqual({ dir, timezone: t.forkling.timezone })
    expect(await paidCall(t)).not.toBeNull()
    expect(t.budget.spentUsd).toBeCloseTo(start + CALL_USD, 10)
    // The line is on disk before anything else happens.
    expect(journalExists()).toBe(true)
    if (point === 'before brain/budget.json') faults.throwOnWrite = 'brain/budget.json'
    if (point === 'before mind/state.json') faults.throwOnWrite = 'mind/state.json'
    if (point === 'before the prune') faults.skipPrune = true
    if (point !== 'after the call') {
      try {
        writeWorld(t)
      } catch (e) {
        expect(String(e)).toMatch(/crash before/)
      }
    }
    faults.throwOnWrite = null
    faults.skipPrune = false
    // The next tick folds what is on disk; the next one again, after a clean write, still counts the call once.
    const next = tickAt('2026-12-16T13:00:20Z')
    expect(next.budget.spentUsd).toBeCloseTo(start + CALL_USD, 10)
    expect(next.budget.journalProblem).toBeUndefined()
    writeWorld(next)
    expect(spentOnDisk()).toBeCloseTo(start + CALL_USD, 10)
    expect(journalExists()).toBe(false)
    expect(tickAt('2026-12-16T13:00:40Z').budget.spentUsd).toBeCloseTo(start + CALL_USD, 10)
  })

  it.each(['brain/budget.json', 'mind/state.json'])('writes brain/budget.json before mind/state.json: a crash before %s never loses a settled job\'s cost (counted again at worst)', async (at) => {
    setV5(true)
    const start = tickAt('2026-12-16T13:00:00Z').budget.spentUsd
    const call: BudgetCall = { at: '2026-12-16T12:59:00.000Z', kind: 'tinker', model: MODEL, ...USAGE, usd: 0.9 }
    mkdirSync(join(dir, 'mind/builds'), { recursive: true })
    writeFileSync(join(dir, 'mind/builds/job-1.result.json'), JSON.stringify({ id: 'job-1', kind: 'tinker', status: 'failed', reason: 'no', calls: [call], at: call.at }))
    const t = tickAt('2026-12-16T13:00:00Z')
    settleJobs(t)
    expect(t.budget.spentUsd).toBeCloseTo(start + 0.9, 10)
    // settleJobs keeps recordCall (rule 4): the job's call is not in the journal.
    expect(journalExists()).toBe(false)
    faults.throwOnWrite = at
    expect(() => writeWorld(t)).toThrow(/crash before/)
    faults.throwOnWrite = null
    // Before budget.json: neither file moved, so the job is still unseen. Before mind/state.json: budget.json holds the cost already.
    if (at === 'mind/state.json') expect(spentOnDisk()).toBeCloseTo(start + 0.9, 10)
    const next = tickAt('2026-12-16T13:00:20Z')
    settleJobs(next)
    expect(next.budget.spentUsd).toBeGreaterThanOrEqual(start + 0.9 - 1e-9)
  })

  it('a full disk on an append closes the guard for the rest of the tick: no further call is made', async () => {
    setV5(true)
    let calls = 0
    const counting: LlmClient = { ...noBatch, complete: async <T,>() => (calls++, { parsed: {} as T, stopReason: 'end_turn' as const, usage: USAGE }) }
    const t = createTick(dir, { now: new Date('2026-12-16T13:00:00Z'), llm: counting, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    faults.fullDisk = true
    expect(await paidCall(t)).not.toBeNull()
    faults.fullDisk = false
    expect(calls).toBe(1)
    expect(t.budget.journalProblem).toBe('unwritable')
    // The call is still booked in memory.
    expect(t.calls).toHaveLength(1)
    expect(await paidCall(t)).toBeNull()
    expect(await paidCall(t)).toBeNull()
    expect(calls).toBe(1)
    expect(t.notes.join(' ')).toMatch(/monthly budget reached/)
  })

  it('reports the journal problem in health from the tick\'s folded ledger', async () => {
    setV5(true)
    mkdirSync(join(dir, 'brain'), { recursive: true })
    writeFileSync(join(dir, BUDGET_JOURNAL), 'not a line\n')
    const t = tickAt('2026-12-16T13:00:00Z')
    expect(t.budget.journalProblem).toBe('unreadable')
    const { buildHealth } = await import('../src/health.ts')
    const line = TickLine.parse({ at: t.nowIso, engine: 'v0.19.4', asleep: false, triggers: [], think: null, calls: [], notes: [], stepBefore: null, stepAfter: null, planId: null, mood: 'content', wrote: [], summary: '' })
    const health = buildHealth(null, line, { today: t.today, nowMs: t.nowMs, goals: t.goals, mind: t.mind, budget: t.budget, credits: t.credits })
    expect(health.spend.journal).toBe('unreadable')
    expect(health.warnings[0]).toMatch(/^budget journal unreadable: no model calls/)
  })

  it('with v5 off: no journal, no new keys, brain/budget.json as before', async () => {
    setV5(false)
    const t = tickAt('2026-12-16T13:00:00Z')
    expect(t.budgetJournal).toBeNull()
    expect(await paidCall(t)).not.toBeNull()
    expect(journalExists()).toBe(false)
    expect(t.budget).not.toHaveProperty('journalN')
    expect(t.budget).not.toHaveProperty('journalProblem')
    writeWorld(t)
    const after = JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8'))
    expect(after).not.toHaveProperty('journalN')
    expect(after).not.toHaveProperty('journalProblem')
    expect(after.spentUsd).toBeCloseTo(t.budget.spentUsd, 10)
    expect(journalExists()).toBe(false)
  })
})
