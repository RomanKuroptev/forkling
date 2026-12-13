import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetLedger } from '@forkling/schema'
import { BUDGET_JOURNAL, costUsd, monthOf, recordCall, rollLedger } from '../src/budget.ts'
import { fakeFetch, fakeModel } from '../src/fast-forward-fakes.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * The budget journal in the REAL tick (`runTick`, every step), not its pieces: whatever point the tick dies at after paying for calls,
 * the next ticks count every call once; a full disk closes the guard for the rest of the tick; and with v5 off nothing changes.
 * A "crash" is a throw out of `runTick` at that point: nothing after it runs, and the next tick starts from what is on disk.
 */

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
const TZ = 'Europe/Stockholm'

/** The fast-forward's fake model, counting what each call cost by the same price table the tick uses. */
function countingModel() {
  const inner = fakeModel({ v5: true })
  const paid: number[] = []
  const llm: LlmClient = {
    ...inner,
    async complete<T>(req: LlmRequest<T>) {
      const r = await inner.complete(req)
      paid.push(costUsd(req.model, r.usage))
      return r
    },
  }
  return { llm, paid, total: () => paid.reduce((a, b) => a + b, 0) }
}

let dir: string
beforeEach(() => {
  Object.assign(faults, { fullDisk: false, step: 0, throwOnWrite: null, skipPrune: false })
  dir = mkdtempSync(join(tmpdir(), 'v5-journal-runtick-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const setV5 = (on: boolean) => writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on } }))
const deps = (llm: LlmClient, iso: string) => ({ now: new Date(iso), llm, fetchImpl: fakeFetch, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
const ledgerOnDisk = () => BudgetLedger.parse(JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8')))
const journalExists = () => existsSync(join(dir, BUDGET_JOURNAL))
// The first tick of the next morning: it plans the day, so it pays for calls.
const MORNING = '2026-12-11T08:00:00.000Z'
const later = (s: number) => new Date(Date.parse(MORNING) + s * 1000).toISOString()

describe('the budget journal in runTick (v5 on)', () => {
  /** The points a tick can die at after its calls were paid for: before each file the end of the tick writes, and before the prune. */
  const CRASH_POINTS = ['forkling.json', 'mind/goals.json', 'brain/budget.json', 'mind/state.json', 'mind/health.json', 'the prune', 'none'] as const

  it.each(CRASH_POINTS)('a crash before %s: the next ticks count every paid call exactly once', async (point) => {
    setV5(true)
    const m = countingModel()
    if (point === 'the prune') faults.skipPrune = true
    else if (point !== 'none') faults.throwOnWrite = point
    let crashed = false
    try {
      await runTick(dir, deps(m.llm, MORNING))
    } catch (e) {
      crashed = true
      expect(String(e)).toMatch(/crash before/)
    }
    expect(crashed).toBe(point !== 'none' && point !== 'the prune')
    Object.assign(faults, { throwOnWrite: null, skipPrune: false })
    const paid = m.total()
    expect(m.paid.length).toBeGreaterThan(0)

    // Two clean ticks after it: the first folds what the crash left, the second shows nothing is counted twice.
    const quiet = countingModel()
    await runTick(dir, deps(quiet.llm, later(20)))
    await runTick(dir, deps(quiet.llm, later(40)))
    const l = ledgerOnDisk()
    expect(l.spentUsd).toBeCloseTo(paid + quiet.total(), 10)
    expect(l.byKind ? Object.values(l.byKind).reduce((n, k) => n + k.calls, 0) : 0).toBe(m.paid.length + quiet.paid.length)
    expect(l.journalProblem).toBeUndefined()
    expect(journalExists()).toBe(false)
  })

  it('a full disk on the first append closes the guard for the rest of the tick, and the call is still counted', async () => {
    setV5(true)
    const m = countingModel()
    faults.fullDisk = true
    await runTick(dir, deps(m.llm, MORNING))
    faults.fullDisk = false
    // The first paid call is the only one: canSpend says no to every later call of this tick.
    expect(m.paid.length).toBe(1)
    const l = ledgerOnDisk()
    expect(l.journalProblem).toBe('unwritable')
    expect(l.spentUsd).toBeCloseTo(m.total(), 10)
    // The next tick folds a clean journal (the half line is a torn tail), clears the problem, and may spend again.
    const next = countingModel()
    await runTick(dir, deps(next.llm, later(20)))
    const after = ledgerOnDisk()
    expect(after.journalProblem).toBeUndefined()
    expect(after.spentUsd).toBeCloseTo(m.total() + next.total(), 10)
  })
})

describe('with v5 off, runTick is byte for byte as before', () => {
  it('no journal file, no new keys, and brain/budget.json is the stored ledger with recordCall over the tick calls', async () => {
    setV5(false)
    const before = BudgetLedger.parse({ month: '2026-12', capUsd: 15, serverUsd: 8, spentUsd: 1.25 })
    writeFileSync(join(dir, 'brain/budget.json'), `${JSON.stringify(before, null, 2)}\n`)
    const m = countingModel()
    const out = await runTick(dir, deps(m.llm, MORNING))
    const calls = 'calls' in out ? out.calls : []
    expect(calls.length).toBeGreaterThan(0)
    expect(journalExists()).toBe(false)
    expect(existsSync(`${join(dir, BUDGET_JOURNAL)}.tmp`)).toBe(false)
    // The very bytes the v4 code writes: writeJson of the rolled ledger with each call booked by recordCall.
    const expected = calls.reduce(recordCall, rollLedger(before, monthOf(TZ, Date.parse(MORNING))))
    expect(readFileSync(join(dir, 'brain/budget.json'), 'utf8')).toBe(`${JSON.stringify(expected, null, 2)}\n`)
    const raw = JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8'))
    expect(raw).not.toHaveProperty('journalN')
    expect(raw).not.toHaveProperty('journalProblem')
    expect(readFileSync(join(dir, 'mind/health.json'), 'utf8')).not.toContain('"journal"')
  })
})
