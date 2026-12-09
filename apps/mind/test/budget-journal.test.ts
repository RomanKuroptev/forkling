import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BudgetLedger, type BudgetCall } from '@forkling/schema'
import { BUDGET_JOURNAL, canSpend, foldBudgetJournal, JOURNAL_MAX_LINES, pruneBudgetJournal, readBudgetJournal, readBudgetNow, recordCall, recordJournaled, rollLedger } from '../src/budget.ts'

const tz = 'Europe/Stockholm'
const ledger = (over: Record<string, unknown> = {}) => BudgetLedger.parse({ month: '2026-12', capUsd: 15, serverUsd: 8, ...over })
const call = (usd: number, at = '2026-12-10T10:00:00.000Z', kind = 'decide'): BudgetCall => ({ at, kind, model: 'claude-haiku-5-5', input: 100, cacheRead: 0, cacheWrite: 0, output: 10, usd })

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forkling-journal-'))
  mkdirSync(join(dir, 'brain'), { recursive: true })
  mkdirSync(join(dir, 'mind'), { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const journalPath = () => join(dir, BUDGET_JOURNAL)
const journalText = () => readFileSync(journalPath(), 'utf8')
const v5On = () => writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
const writeLedger = (l: BudgetLedger) => writeFileSync(join(dir, 'brain/budget.json'), JSON.stringify(l, null, 2) + '\n')
const line = (n: number, c: BudgetCall) => JSON.stringify({ n, call: c }) + '\n'

describe('recordCall without a journal (v5 off: nothing changes)', () => {
  it('books exactly as before and never adds journalN', () => {
    const l = ledger()
    const a = recordCall(l, call(0.5))
    const b = recordJournaled(l, call(0.5), null)
    expect(a).toEqual(b)
    expect('journalN' in a).toBe(false)
    expect(a.spentUsd).toBe(0.5)
    expect(existsSync(journalPath())).toBe(false)
  })

  it('reduce over recordCall stays safe (an index is never taken for a journal)', () => {
    const l = [call(0.1), call(0.2)].reduce(recordCall, ledger())
    expect(l.spentUsd).toBeCloseTo(0.3, 10)
    expect('journalN' in l).toBe(false)
    expect(existsSync(journalPath())).toBe(false)
  })

  it('rollLedger keeps no journalN on a ledger that never had one', () => {
    expect('journalN' in rollLedger(ledger({ spentUsd: 1 }), '2027-01')).toBe(false)
  })
})

describe('recordJournaled with a journal (v5)', () => {
  it('appends each call as one numbered line the moment it is booked', () => {
    let l = ledger()
    l = recordJournaled(l, call(0.25), { dir })
    l = recordJournaled(l, call(0.5), { dir })
    expect(l.journalN).toBe(2)
    expect(l.spentUsd).toBe(0.75)
    const lines = journalText().split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[2]).toBe('')
    expect(JSON.parse(lines[0]!)).toEqual({ n: 1, call: call(0.25) })
    expect(JSON.parse(lines[1]!)).toEqual({ n: 2, call: call(0.5) })
  })

  it('numbers from the ledger journalN, so numbers never repeat after a prune', () => {
    const l = recordJournaled(ledger({ journalN: 41 }), call(0.1), { dir })
    expect(l.journalN).toBe(42)
    expect(JSON.parse(journalText()).n).toBe(42)
  })

  it('a throw after a booked call loses nothing: the next fold counts it', () => {
    const start = ledger({ journalN: 0 })
    writeLedger(start)
    const tick = () => {
      recordJournaled(start, call(0.4), { dir })
      throw new Error('the tick broke after the call')
    }
    expect(tick).toThrow()
    const folded = foldBudgetJournal(dir, start, tz)
    expect(folded.spentUsd).toBe(0.4)
    expect(folded.journalN).toBe(1)
    expect(folded.byKind.decide?.calls).toBe(1)
  })

  it('cuts a torn tail off before appending, so it never becomes an unreadable middle line', () => {
    writeFileSync(journalPath(), line(1, call(0.1)) + '{"n":2,"call":{"at":"2026-12-10')
    const l = recordJournaled(ledger({ journalN: 1 }), call(0.2), { dir })
    expect(l.journalN).toBe(2)
    expect(journalText()).toBe(line(1, call(0.1)) + line(2, call(0.2)))
    expect(readBudgetJournal(dir).problem).toBeUndefined()
  })

  it('when the line cannot be written, the call is still booked and the guard stops', () => {
    mkdirSync(journalPath()) // a folder where the file should be: the append fails
    const l = recordJournaled(ledger(), call(0.3), { dir })
    expect(l.spentUsd).toBe(0.3)
    expect(l.journalProblem).toBe('unwritable')
    expect(canSpend(l, 0.001)).toBe(false)
  })
})

describe('foldBudgetJournal', () => {
  it('applies only entries above the ledger journalN (a crash between the budget write and the prune does not double-count)', () => {
    let l = ledger({ journalN: 0 })
    l = recordJournaled(l, call(0.25), { dir })
    l = recordJournaled(l, call(0.5), { dir })
    writeLedger(l) // the budget write happened; the prune did not
    const again = foldBudgetJournal(dir, l, tz)
    expect(again.spentUsd).toBe(0.75)
    expect(again.journalN).toBe(2)
    expect(again.byKind.decide?.calls).toBe(2)
  })

  it('applies entries in number order and skips a number already seen', () => {
    writeFileSync(journalPath(), line(1, call(0.1)) + line(2, call(0.2)) + line(2, call(0.2)) + line(3, call(0.3)))
    const l = foldBudgetJournal(dir, ledger({ journalN: 1 }), tz)
    expect(l.spentUsd).toBe(0.5)
    expect(l.journalN).toBe(3)
  })

  it('returns the ledger untouched when there is no journal', () => {
    const l = ledger({ spentUsd: 2 })
    expect(foldBudgetJournal(dir, l, tz)).toEqual(l)
  })

  it('skips a torn last line (a crash mid-append), never throws', () => {
    writeFileSync(journalPath(), line(1, call(0.1)) + '{"n":2,"call":{"at"')
    const l = foldBudgetJournal(dir, ledger(), tz)
    expect(l.spentUsd).toBe(0.1)
    expect(l.journalN).toBe(1)
    expect(l.journalProblem).toBeUndefined()
    expect(canSpend(l, 1)).toBe(true)
  })

  it('an unparseable earlier line fails closed: the guard treats the month as at the cap', () => {
    writeFileSync(journalPath(), line(1, call(0.1)) + 'not json\n' + line(3, call(0.3)))
    const l = foldBudgetJournal(dir, ledger(), tz)
    expect(l.journalProblem).toBe('unreadable')
    expect(canSpend(l, 0)).toBe(false)
    expect(canSpend(l, 0.001, [])).toBe(false)
  })

  it('a complete line that is not a journal entry is unreadable too', () => {
    writeFileSync(journalPath(), JSON.stringify({ n: 1, call: { at: 'yesterday' } }) + '\n')
    expect(foldBudgetJournal(dir, ledger(), tz).journalProblem).toBe('unreadable')
  })

  it(`past ${JOURNAL_MAX_LINES} lines without a clean tick, the guard stops all calls`, () => {
    const many = Array.from({ length: JOURNAL_MAX_LINES + 1 }, (_, i) => line(i + 1, call(0)))
    writeFileSync(journalPath(), many.join(''))
    const l = foldBudgetJournal(dir, ledger(), tz)
    expect(l.journalProblem).toBe('too long')
    expect(canSpend(l, 0)).toBe(false)
  })

  it(`at exactly ${JOURNAL_MAX_LINES} lines it still folds and allows calls`, () => {
    writeFileSync(journalPath(), Array.from({ length: JOURNAL_MAX_LINES }, (_, i) => line(i + 1, call(0))).join(''))
    const l = foldBudgetJournal(dir, ledger(), tz)
    expect(l.journalProblem).toBeUndefined()
    expect(l.journalN).toBe(JOURNAL_MAX_LINES)
  })

  it('clears a problem a ledger carried from an earlier fold once the journal reads cleanly', () => {
    writeFileSync(journalPath(), line(1, call(0.1)))
    const l = foldBudgetJournal(dir, ledger({ journalProblem: 'unreadable' }), tz)
    expect(l.journalProblem).toBeUndefined()
    expect('journalProblem' in l).toBe(false)
  })

  describe('an entry for another month than the ledger (the rule: later months roll the ledger forward, earlier months are dropped)', () => {
    it('folds an entry of the next month into that month: the ledger rolls first, the old month goes to history', () => {
      writeFileSync(journalPath(), line(1, call(0.1, '2026-12-31T20:00:00.000Z')) + line(2, call(0.2, '2026-12-31T23:30:00.000Z')))
      // 23:30Z on 31 December is 00:30 on 1 January in Stockholm.
      const l = foldBudgetJournal(dir, ledger({ spentUsd: 3 }), tz)
      expect(l.month).toBe('2027-01')
      expect(l.spentUsd).toBe(0.2)
      expect(l.history.at(-1)).toEqual({ month: '2026-12', spentUsd: 3.1, calls: 1 })
      expect(l.journalN).toBe(2)
    })

    it('drops an entry of a month before the ledger (that month is closed and cannot move this month cap), but counts it as seen', () => {
      writeFileSync(journalPath(), line(1, call(5, '2026-11-30T10:00:00.000Z')) + line(2, call(0.2)))
      const l = foldBudgetJournal(dir, ledger({ spentUsd: 1 }), tz)
      expect(l.month).toBe('2026-12')
      expect(l.spentUsd).toBe(1.2)
      expect(l.journalN).toBe(2)
    })
  })
})

describe('pruneBudgetJournal', () => {
  it('drops the lines the written budget.json already counts and deletes an empty journal', () => {
    let l = ledger({ journalN: 0 })
    l = recordJournaled(l, call(0.1), { dir })
    l = recordJournaled(l, call(0.2), { dir })
    writeLedger(l)
    pruneBudgetJournal(dir)
    expect(existsSync(journalPath())).toBe(false)
    expect(readdirSync(join(dir, 'brain'))).toEqual(['budget.json'])
  })

  it('keeps the lines budget.json does not count yet (it reads journalN from disk, not from memory)', () => {
    writeLedger(ledger({ journalN: 1 }))
    writeFileSync(journalPath(), line(1, call(0.1)) + line(2, call(0.2)) + '{"n":3')
    pruneBudgetJournal(dir)
    expect(journalText()).toBe(line(2, call(0.2)))
  })

  it('leaves an unreadable journal as it is, for Roman to see', () => {
    writeLedger(ledger({ journalN: 5 }))
    const text = line(1, call(0.1)) + 'garbage\n'
    writeFileSync(journalPath(), text)
    pruneBudgetJournal(dir)
    expect(journalText()).toBe(text)
  })

  it('does nothing when budget.json has no journalN (v5 off), even if a journal file is there', () => {
    writeLedger(ledger())
    writeFileSync(journalPath(), line(1, call(0.1)))
    pruneBudgetJournal(dir)
    expect(journalText()).toBe(line(1, call(0.1)))
  })
})

describe('readBudgetNow (the guards outside a tick)', () => {
  it('v5 off: reads budget.json and rolls it as before, never reads the journal, writes nothing', () => {
    const stored = ledger({ spentUsd: 2 })
    writeLedger(stored)
    writeFileSync(journalPath(), line(1, call(5)))
    const before = readFileSync(join(dir, 'brain/budget.json'))
    const l = readBudgetNow(dir, '2026-12', tz)
    expect(l).toEqual(stored)
    expect('journalN' in l).toBe(false)
    expect(readFileSync(join(dir, 'brain/budget.json')).equals(before)).toBe(true)
    expect(journalText()).toBe(line(1, call(5)))
  })

  it('v5 off with no ledger: an empty month', () => {
    expect(readBudgetNow(dir, '2026-12', tz)).toEqual(BudgetLedger.parse({ month: '2026-12' }))
  })

  it('v5 on: folds the journal (read-only) and rolls to the month', () => {
    v5On()
    writeLedger(ledger({ spentUsd: 2, journalN: 0 }))
    appendFileSync(journalPath(), line(1, call(5)))
    const l = readBudgetNow(dir, '2026-12', tz)
    expect(l.spentUsd).toBe(7)
    expect(l.journalN).toBe(1)
    expect(journalText()).toBe(line(1, call(5)))
    expect(JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8')).spentUsd).toBe(2)
  })

  it('v5 on: an unreadable journal stops the guard here too', () => {
    v5On()
    writeLedger(ledger({ journalN: 0 }))
    writeFileSync(journalPath(), 'x\n' + line(2, call(0.1)))
    expect(canSpend(readBudgetNow(dir, '2026-12', tz), 0)).toBe(false)
  })
})
