import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetLedger, type BudgetCall } from '@forkling/schema'

// A full disk: Linux writes what fits and returns the count without throwing. `mode` picks what the next write does.
const fake = vi.hoisted(() => ({ mode: 'real' as 'real' | 'half-then-zero' | 'half-then-throw', calls: 0, rmThrows: false }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  // budget.ts calls it only as writeSync(fd, buffer, offset, length).
  const writeSync = ((fd: number, buf: Buffer, offset: number, length: number) => {
    if (fake.mode === 'real') return real.writeSync(fd, buf, offset, length)
    fake.calls++
    if (fake.calls === 1) return real.writeSync(fd, buf, offset, Math.floor(length / 2))
    if (fake.mode === 'half-then-throw') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    return 0
  }) as typeof real.writeSync
  // A prune that fails: its first remove throws.
  const rmSync = ((...a: Parameters<typeof real.rmSync>) => {
    if (fake.rmThrows) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
    return real.rmSync(...a)
  }) as typeof real.rmSync
  return { ...real, default: { ...real, writeSync, rmSync }, writeSync, rmSync }
})

const { BUDGET_JOURNAL, canSpend, catchUpJournal, foldBudgetJournal, journalSessionCall, pruneBudgetJournal, readBudgetJournal, readBudgetNow, recordJournaled, resetJournalWriters, writeAllSync } = await import('../src/budget.ts')

const tz = 'Europe/Stockholm'
const call = (usd: number): BudgetCall => ({ at: '2026-12-10T10:00:00.000Z', kind: 'decide', model: 'claude-haiku-5-5', input: 100, cacheRead: 0, cacheWrite: 0, output: 10, usd })
const line = (n: number, c: BudgetCall) => JSON.stringify({ n, call: c }) + '\n'

let dir: string
beforeEach(() => {
  fake.mode = 'real'
  fake.calls = 0
  fake.rmThrows = false
  resetJournalWriters()
  dir = mkdtempSync(join(tmpdir(), 'forkling-journal-short-'))
  mkdirSync(join(dir, 'brain'), { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('a short write on a full disk', () => {
  for (const mode of ['half-then-zero', 'half-then-throw'] as const) {
    it(`${mode}: the call is booked, the ledger is unwritable, and the half line on disk is skipped as torn`, () => {
      writeFileSync(join(dir, BUDGET_JOURNAL), line(1, call(5)))
      const start = BudgetLedger.parse({ month: '2026-12', capUsd: 15, journalN: 0 })
      fake.mode = mode
      // The first call is line 1 on disk and in the ledger (journalN 1), as a tick that booked it holds it.
      const l = recordJournaled({ ...recordJournaled(start, call(5), null), journalN: 1 }, call(2), { dir, timezone: tz })
      fake.mode = 'real'
      expect(l.journalProblem).toBe('unwritable')
      expect(l.spentUsd).toBe(7)
      expect(canSpend(l, 0)).toBe(false)
      const text = readFileSync(join(dir, BUDGET_JOURNAL), 'utf8')
      expect(text.startsWith(line(1, call(5)))).toBe(true)
      expect(text.endsWith('\n')).toBe(false)
      expect(readBudgetJournal(dir).problem).toBeUndefined()
      // Without the flag, a fold of the disk would show $5 of the $7 spent; with it the guard is closed.
      expect(foldBudgetJournal(dir, start, tz).spentUsd).toBe(5)
    })
  }

  it('writeAllSync loops over partial writes until every byte is written', () => {
    const data = Buffer.from('0123456789')
    const got: string[] = []
    writeAllSync(7, data, (_fd, buf, offset, length) => {
      const n = Math.min(3, length)
      got.push(buf.subarray(offset, offset + n).toString())
      return n
    })
    expect(got.join('')).toBe('0123456789')
    expect(got).toHaveLength(4)
  })

  it('writeAllSync throws when a write makes no progress', () => {
    expect(() => writeAllSync(7, Buffer.from('abc'), () => 0)).toThrow(/short write: 0 of 3/)
  })
})

describe('a write fault followed by a second event heals without a person and never under-counts', () => {
  const budgetPath = () => join(dir, 'brain/budget.json')
  const stored = () => BudgetLedger.parse(JSON.parse(readFileSync(budgetPath(), 'utf8')))
  const write = (l: BudgetLedger) => writeFileSync(budgetPath(), JSON.stringify(l, null, 2) + '\n')

  /** A tick whose first call hits a full disk; `after` is what goes wrong once budget.json is written. */
  function faultTick(after: 'crash before the prune' | 'failed prune' | 'second call') {
    // Before: two calls journaled and counted, the prune of the last tick not run.
    write(BudgetLedger.parse({ month: '2026-12', capUsd: 15, spentUsd: 3, journalN: 2 }))
    writeFileSync(join(dir, BUDGET_JOURNAL), line(1, call(1)) + line(2, call(2)))
    let l = foldBudgetJournal(dir, stored(), tz)
    fake.mode = 'half-then-zero'
    l = recordJournaled(l, call(0.5), { dir, timezone: tz })
    fake.mode = 'real'
    expect(l.journalProblem).toBe('unwritable')
    expect(l.journalN).toBe(3)
    // A second call in the same tick (an outside call, say) is booked in memory only, never appended after the lost line.
    if (after === 'second call') l = recordJournaled(l, call(0.25), { dir, timezone: tz })
    write(l)
    if (after === 'failed prune') {
      fake.rmThrows = true
      expect(() => pruneBudgetJournal(dir)).toThrow()
      fake.rmThrows = false
    } else if (after === 'second call') pruneBudgetJournal(dir)
    return after === 'second call' ? 3.75 : 3.5
  }

  for (const after of ['crash before the prune', 'failed prune', 'second call'] as const) {
    it(`unwritable, then ${after}`, () => {
      const truth = faultTick(after)
      // The next tick: the fold reads cleanly (1 and 2 are counted, the torn half line is skipped), so the guard opens.
      let l = foldBudgetJournal(dir, stored(), tz)
      expect(l.journalProblem).toBeUndefined()
      expect(l.spentUsd).toBe(truth)
      expect(canSpend(l, 0.01)).toBe(true)
      expect(readBudgetNow(dir, '2026-12', tz).spentUsd).toBe(truth)
      // It pays for a call, appended as 4 after the old lines, writes, and prunes.
      l = recordJournaled(l, call(0.125), { dir, timezone: tz })
      expect(l.journalN).toBe(4)
      expect(l.journalProblem).toBeUndefined()
      // Even if this prune fails too, the journal still folds cleanly.
      expect(foldBudgetJournal(dir, stored(), tz)).toMatchObject({ spentUsd: truth + 0.125, journalN: 4 })
      write(l)
      pruneBudgetJournal(dir)
      const next = foldBudgetJournal(dir, stored(), tz)
      expect(next.journalProblem).toBeUndefined()
      expect(next.spentUsd).toBe(truth + 0.125)
    })
  }
})


describe('a build session whose append fails on a full disk (two bookers, v5)', () => {
  const session = (usd: number): BudgetCall => ({ ...call(usd), kind: 'session', job: 'session-1' })
  const journal = () => ({ dir, timezone: tz })
  const write = (l: BudgetLedger) => writeFileSync(join(dir, 'brain/budget.json'), JSON.stringify(l, null, 2) + '\n')

  it('nobody appends after it until a budget.json that passes its number is on disk; nothing is counted twice or lost', () => {
    let l: BudgetLedger = { ...BudgetLedger.parse({ month: '2026-12', capUsd: 15 }), journalN: 0 }
    write(l)
    expect(journalSessionCall(dir, session(1))).toBe(true) // line 1
    fake.mode = 'half-then-throw'
    expect(journalSessionCall(dir, session(2))).toBe(false) // number 2 is lost: this call is booked at the settle
    fake.mode = 'real'
    expect(journalSessionCall(dir, session(4))).toBe(false) // never after a lost line
    // The tick's next call: line 1 is folded, number 2 is passed, the guard stops, and nothing is appended.
    l = recordJournaled(l, call(0.5), journal())
    expect(l).toMatchObject({ journalN: 2, spentUsd: 1.5, journalProblem: 'unwritable' })
    expect(readBudgetJournal(dir).entries.map((e) => e.n)).toEqual([1])
    write(l)
    pruneBudgetJournal(dir)
    // budget.json still says `unwritable`, so a session waits for the next tick, whose fold clears it and writes it again.
    expect(journalSessionCall(dir, session(16))).toBe(false)
    write(foldBudgetJournal(dir, readBudgetNow(dir, '2026-12', tz), tz))
    // Counted: the session appends again, after the number that was lost.
    expect(journalSessionCall(dir, session(8))).toBe(true)
    expect(readBudgetJournal(dir, 2).entries.map((e) => e.n)).toEqual([3])
    // On disk: 1 + 0.5 + 8; the settle books the 2, the 4 and the 16 (their calls have no job), so each is counted once.
    expect(readBudgetNow(dir, '2026-12', tz).spentUsd).toBe(9.5)
    expect(readBudgetNow(dir, '2026-12', tz).journalProblem).toBeUndefined()
  })

  it("the tick's write passes the lost number even when the tick made no call, so appends start again", () => {
    const l = { ...BudgetLedger.parse({ month: '2026-12', capUsd: 15 }), journalN: 0 }
    write(l)
    fake.mode = 'half-then-throw'
    expect(journalSessionCall(dir, session(2))).toBe(false)
    fake.mode = 'real'
    const caught = catchUpJournal(journal(), l)
    expect(caught).toMatchObject({ journalN: 1, spentUsd: 0, journalProblem: 'unwritable' })
    write(caught)
    pruneBudgetJournal(dir)
    write(foldBudgetJournal(dir, readBudgetNow(dir, '2026-12', tz), tz)) // the next tick
    expect(journalSessionCall(dir, session(1))).toBe(true)
    expect(readBudgetNow(dir, '2026-12', tz)).toMatchObject({ spentUsd: 1, journalN: 2 })
  })
})
