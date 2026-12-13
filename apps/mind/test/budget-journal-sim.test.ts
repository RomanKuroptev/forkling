import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetLedger, type BudgetCall } from '@forkling/schema'
import { BUDGET_JOURNAL, canSpend, foldBudgetJournal, JOURNAL_MAX_LINES, monthOf, pruneBudgetJournal, readBudgetNow, recordJournaled, rollLedger } from '../src/budget.ts'

// A full disk on demand: the next append writes half its line and then makes no progress, so it is `unwritable`.
const disk = vi.hoisted(() => ({ fullOnce: false, step: 0 }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const writeSync = ((fd: number, buf: Buffer, offset: number, length: number) => {
    if (!disk.fullOnce) return real.writeSync(fd, buf, offset, length)
    if (disk.step++ === 0) return real.writeSync(fd, buf, offset, Math.max(1, Math.floor(length / 2)))
    disk.fullOnce = false
    disk.step = 0
    return 0
  }) as typeof real.writeSync
  return { ...real, default: { ...real, writeSync }, writeSync }
})

// A tick as lane B wires the journal (C.md "Needs from other lanes", rules 1, 3, 5, 6 and 7), so these tests pin the rules
// the wiring must follow, not only the functions.
const tz = 'Europe/Stockholm'
const budgetPath = (dir: string) => join(dir, 'brain/budget.json')
const readStored = (dir: string, month: string): BudgetLedger =>
  existsSync(budgetPath(dir)) ? BudgetLedger.parse(JSON.parse(readFileSync(budgetPath(dir), 'utf8'))) : BudgetLedger.parse({ month, capUsd: 15, serverUsd: 8 })

/** Rule 1: read the stored ledger, then fold it, before anything else; keep the stored one for rule 6. */
function readWorldBudget(dir: string, month: string) {
  const stored = readStored(dir, month)
  return { stored, folded: foldBudgetJournal(dir, stored, tz) }
}

/** Rules 5, 6 and 7: budget.json is written (before mind/state.json) when it changed or its journalN differs from disk; the prune runs only after that write. */
function writeWorldBudget(dir: string, budget: BudgetLedger, folded: BudgetLedger, stored: BudgetLedger, between?: () => void): boolean {
  const changed = JSON.stringify(budget) !== JSON.stringify(folded) || budget.journalN !== stored.journalN
  if (changed) writeFileSync(budgetPath(dir), JSON.stringify(budget, null, 2) + '\n')
  between?.()
  if (changed) pruneBudgetJournal(dir)
  return changed
}

const callAt = (at: string, usd: number): BudgetCall => ({ at, kind: 'decide', model: 'claude-haiku-5-5', input: 1, cacheRead: 0, cacheWrite: 0, output: 1, usd })

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forkling-journal-sim-'))
  mkdirSync(join(dir, 'brain'), { recursive: true })
  mkdirSync(join(dir, 'mind'), { recursive: true })
  writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('too long clears once a tick finishes (rule 6)', () => {
  it('a fold that only moves journalN still writes budget.json, so the prune empties the journal and the guard opens again', () => {
    writeFileSync(budgetPath(dir), JSON.stringify(BudgetLedger.parse({ month: '2026-12', capUsd: 15, journalN: 0 }), null, 2) + '\n')
    const lines = Array.from({ length: JOURNAL_MAX_LINES + 5 }, (_, i) => JSON.stringify({ n: i + 1, call: callAt('2026-12-10T10:00:00.000Z', 0.001) }) + '\n')
    writeFileSync(join(dir, BUDGET_JOURNAL), lines.join(''))

    const first = readWorldBudget(dir, '2026-12')
    expect(first.folded.journalProblem).toBe('too long')
    expect(canSpend(first.folded, 0)).toBe(false)
    // The tick makes no call (the guard says no), so the ledger is the folded one; rule 6 still writes it.
    expect(writeWorldBudget(dir, first.folded, first.folded, first.stored)).toBe(true)
    expect(existsSync(join(dir, BUDGET_JOURNAL))).toBe(false)

    const second = readWorldBudget(dir, '2026-12')
    expect(second.folded.journalProblem).toBeUndefined()
    expect(second.folded.spentUsd).toBeCloseTo((JOURNAL_MAX_LINES + 5) * 0.001, 8)
    expect(canSpend(second.folded, 0.01)).toBe(true)
  })
})

describe('a fold across a month end', () => {
  it('books each call in its own month and keeps history right after a crash on 31 December', () => {
    writeFileSync(budgetPath(dir), JSON.stringify(BudgetLedger.parse({ month: '2026-12', capUsd: 15, spentUsd: 4, calls: [], journalN: 7 }), null, 2) + '\n')
    let budget = readStored(dir, '2026-12')
    budget = recordJournaled(budget, callAt('2026-12-31T22:30:00.000Z', 0.5), { dir, timezone: tz }) // 23:30 in Stockholm
    budget = recordJournaled(budget, callAt('2026-12-31T23:10:00.000Z', 0.25), { dir, timezone: tz }) // 00:10 on 1 January
    // the tick throws here: nothing is written

    const { stored, folded } = readWorldBudget(dir, '2027-01')
    const now = rollLedger(folded, '2027-01')
    expect(now.month).toBe('2027-01')
    expect(now.spentUsd).toBe(0.25)
    expect(now.journalN).toBe(9)
    expect(now.history.at(-1)).toEqual({ month: '2026-12', spentUsd: 4.5, calls: 1 })
    writeWorldBudget(dir, now, folded, stored)
    expect(existsSync(join(dir, BUDGET_JOURNAL))).toBe(false)
    expect(readBudgetNow(dir, '2027-01', tz)).toEqual(now)
  })
})

// --- the crash simulation ---------------------------------------------------------------------------------------------

function prng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
class Crash extends Error {}

/**
 * Random ticks that pay for calls and crash at random points: before any call, mid-append (a torn line), after a booked call,
 * before the budget write, between the budget write and the prune, mid-prune (a stale copy), after the prune. At the start of
 * every tick the folded ledger must equal the true spend of its month, minus only the calls whose append never finished.
 */
function simulate(seed: number, ticks: number, faults = false) {
  const r = prng(seed)
  const d = mkdtempSync(join(tmpdir(), 'forkling-journal-sim-run-'))
  mkdirSync(join(d, 'brain'), { recursive: true })
  mkdirSync(join(d, 'mind'), { recursive: true })
  writeFileSync(join(d, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
  let nowMs = Date.parse('2026-12-29T10:00:00Z')
  const truth = new Map<string, number>()
  const add = (month: string, usd: number) => truth.set(month, Math.round(((truth.get(month) ?? 0) + usd) * 1e8) / 1e8)
  const wrong: string[] = []
  let crashes = 0
  let faultsHit = 0
  try {
    for (let i = 0; i < ticks; i++) {
      nowMs += Math.floor(r() * 3 * 3600_000)
      const month = monthOf(tz, nowMs)
      const crashAt = r() < 0.4 ? Math.floor(r() * 7) : -1
      // A call booked in memory after a failed append, and whether budget.json holds it yet: a crash before the write loses it.
      let lostIfCrash: BudgetCall | null = null
      let written = false
      try {
        const { stored, folded } = readWorldBudget(d, month)
        let budget = rollLedger(folded, month)
        if (Math.abs(budget.spentUsd - (truth.get(month) ?? 0)) > 1e-6) wrong.push(`tick ${i} ${month}: ledger ${budget.spentUsd}, true ${truth.get(month) ?? 0}`)
        for (const h of budget.history) if (Math.abs(h.spentUsd - (truth.get(h.month) ?? 0)) > 1e-6) wrong.push(`tick ${i} history ${h.month}: ${h.spentUsd}, true ${truth.get(h.month)}`)
        if (budget.journalProblem) wrong.push(`tick ${i}: ${budget.journalProblem}`)
        if (crashAt === 0) throw new Crash()
        const k = 1 + Math.floor(r() * 3)
        for (let j = 0; j < k; j++) {
          const call = callAt(new Date(nowMs + j).toISOString(), Math.round(r() * 1000) / 100000)
          if (crashAt === 1 && j === k - 1) {
            // died mid-append: part of a line, no newline. The call was paid for but never booked (the one window left).
            appendFileSync(join(d, BUDGET_JOURNAL), JSON.stringify({ n: (budget.journalN ?? 0) + 1, call }).slice(0, 1 + Math.floor(r() * 40)))
            throw new Crash()
          }
          if (faults && r() < 0.1) {
            disk.fullOnce = true
            faultsHit++
          }
          budget = recordJournaled(budget, call, { dir: d, timezone: tz })
          add(monthOf(tz, Date.parse(call.at)), call.usd)
          if (budget.journalProblem) {
            // the append failed; canSpend now says no to every other call in this tick
            lostIfCrash = call
            break
          }
          if (crashAt === 2 && r() < 0.5) throw new Crash()
        }
        if (crashAt === 3) throw new Crash()
        writeWorldBudget(d, budget, folded, stored, () => {
          written = true
          if (crashAt === 4) throw new Crash()
          if (crashAt === 5) {
            writeFileSync(join(d, `${BUDGET_JOURNAL}.tmp`), 'half a prune')
            throw new Crash()
          }
        })
        if (crashAt === 6) throw new Crash()
      } catch (e) {
        if (!(e instanceof Crash)) throw e
        crashes++
        // The one window a write fault adds: the failed call lived only in memory, and the tick died before budget.json.
        if (lostIfCrash && !written) add(monthOf(tz, Date.parse(lostIfCrash.at)), -lostIfCrash.usd)
      }
      // a guard outside the tick reads the same spend at any moment
      const outside = readBudgetNow(d, month, tz)
      if (Math.abs(outside.spentUsd - (truth.get(month) ?? 0)) > 1e-6) wrong.push(`tick ${i} readBudgetNow ${outside.spentUsd}, true ${truth.get(month) ?? 0}`)
      if (outside.journalProblem) wrong.push(`tick ${i} readBudgetNow: ${outside.journalProblem}`)
    }
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
  return { wrong, crashes, faultsHit }
}

/** 150 ticks of real file writes: a few seconds alone, more on a loaded machine (the full suite ran seed 1 in 7 s). */
const SIM_TIMEOUT_MS = 30_000

describe('the crash simulation: the ledger always equals the true spend', () => {
  for (const seed of [1, 2, 3, 4]) {
    it(`seed ${seed}`, () => {
      const { wrong, crashes } = simulate(seed, 150)
      expect(crashes).toBeGreaterThan(20)
      expect(wrong.slice(0, 5)).toEqual([])
    }, SIM_TIMEOUT_MS)
  }
})

describe('the crash simulation with full-disk faults: no tick ever starts stuck, and nothing is lost but the failed call of a tick that died before its write', () => {
  for (const seed of [5, 6, 7, 8]) {
    it(`seed ${seed}`, () => {
      const { wrong, crashes, faultsHit } = simulate(seed, 150, true)
      expect(crashes).toBeGreaterThan(20)
      expect(faultsHit).toBeGreaterThan(5)
      expect(wrong.slice(0, 5)).toEqual([])
    }, SIM_TIMEOUT_MS)
  }
})

