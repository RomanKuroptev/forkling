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
    l = recordJournaled(l, call(0.25), { dir, timezone: tz })
    l = recordJournaled(l, call(0.5), { dir, timezone: tz })
    expect(l.journalN).toBe(2)
    expect(l.spentUsd).toBe(0.75)
    const lines = journalText().split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[2]).toBe('')
    expect(JSON.parse(lines[0]!)).toEqual({ n: 1, call: call(0.25) })
    expect(JSON.parse(lines[1]!)).toEqual({ n: 2, call: call(0.5) })
  })

  it('numbers from the ledger journalN, so numbers never repeat after a prune', () => {
    const l = recordJournaled(ledger({ journalN: 41 }), call(0.1), { dir, timezone: tz })
    expect(l.journalN).toBe(42)
    expect(JSON.parse(journalText()).n).toBe(42)
  })

  it('a throw after a booked call loses nothing: the next fold counts it', () => {
    const start = ledger({ journalN: 0 })
    writeLedger(start)
    const tick = () => {
      recordJournaled(start, call(0.4), { dir, timezone: tz })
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
    const l = recordJournaled(ledger({ journalN: 1 }), call(0.2), { dir, timezone: tz })
    expect(l.journalN).toBe(2)
    expect(journalText()).toBe(line(1, call(0.1)) + line(2, call(0.2)))
    expect(readBudgetJournal(dir).problem).toBeUndefined()
  })

  it('once the ledger has a journal problem, later calls are booked in memory only and nothing is appended', () => {
    writeFileSync(journalPath(), line(1, call(0.1)))
    for (const journalProblem of ['unwritable', 'unreadable', 'too long'] as const) {
      const l = recordJournaled(ledger({ journalN: 2, journalProblem }), call(0.3), { dir, timezone: tz })
      expect(l.spentUsd).toBe(0.3)
      expect(l.journalN).toBe(2)
      expect(l.journalProblem).toBe(journalProblem)
    }
    expect(journalText()).toBe(line(1, call(0.1)))
  })

  it('creates brain/ when a world has none yet (a fresh world before its first budget.json)', () => {
    rmSync(join(dir, 'brain'), { recursive: true, force: true })
    const l = recordJournaled(ledger(), call(0.3), { dir, timezone: tz })
    expect(l.journalProblem).toBeUndefined()
    expect(l.journalN).toBe(1)
    expect(journalText()).toBe(line(1, call(0.3)))
  })

  it('when the line cannot be written, the call is still booked and the guard stops', () => {
    mkdirSync(journalPath()) // a folder where the file should be: the append fails
    const l = recordJournaled(ledger(), call(0.3), { dir, timezone: tz })
    expect(l.spentUsd).toBe(0.3)
    // The catch-up read before the append (a build session's lines) already fails on the folder, so it is `unreadable`; either stops the guard.
    expect(l.journalProblem).toBe('unreadable')
    expect(canSpend(l, 0.001)).toBe(false)
  })
})

describe('foldBudgetJournal', () => {
  it('applies only entries above the ledger journalN (a crash between the budget write and the prune does not double-count)', () => {
    let l = ledger({ journalN: 0 })
    l = recordJournaled(l, call(0.25), { dir, timezone: tz })
    l = recordJournaled(l, call(0.5), { dir, timezone: tz })
    writeLedger(l) // the budget write happened; the prune did not
    const again = foldBudgetJournal(dir, l, tz)
    expect(again.spentUsd).toBe(0.75)
    expect(again.journalN).toBe(2)
    expect(again.byKind.decide?.calls).toBe(2)
  })

  it('skips the entries budget.json already counts and books the rest in order', () => {
    writeFileSync(journalPath(), line(1, call(0.1)) + line(2, call(0.2)) + line(3, call(0.3)))
    const l = foldBudgetJournal(dir, ledger({ journalN: 1 }), tz)
    expect(l.spentUsd).toBe(0.5)
    expect(l.journalN).toBe(3)
    expect(l.journalProblem).toBeUndefined()
  })

  describe('every entry must be the one before plus 1 (a gap, a repeat or a number out of order is unreadable)', () => {
    const cases: [string, number[], number, number][] = [
      // name, the n of each line (each costs n dollars), the ledger journalN, the n folded up to
      ['a gap', [1, 3], 0, 1],
      ['a repeat', [1, 2, 2, 3], 0, 2],
      ['out of order', [1, 3, 2], 0, 1],
      ['a counted number after an uncounted one', [3, 2], 2, 3],
      ['lines missing before the first', [3, 4], 1, 1],
    ]
    for (const [name, ns, journalN, upTo] of cases) {
      it(`${name}: ${ns.join(', ')} with journalN ${journalN} stops at the first bad line`, () => {
        writeFileSync(journalPath(), ns.map((n) => line(n, call(n))).join(''))
        const l = foldBudgetJournal(dir, ledger({ journalN }), tz)
        expect(l.journalProblem).toBe('unreadable')
        expect(l.journalN).toBe(upTo)
        const counted = ns.filter((n, i) => n > journalN && n <= upTo && ns.indexOf(n) === i).reduce((s, n) => s + n, 0)
        expect(l.spentUsd).toBe(counted)
        expect(canSpend(l, 0)).toBe(false)
      })
    }

    it('the first entry may be at or below journalN + 1 (a crash between the budget write and the prune)', () => {
      writeFileSync(journalPath(), line(4, call(0.4)) + line(5, call(0.5)) + line(6, call(0.6)))
      const l = foldBudgetJournal(dir, ledger({ journalN: 5 }), tz)
      expect(l.journalProblem).toBeUndefined()
      expect(l.spentUsd).toBe(0.6)
      expect(l.journalN).toBe(6)
    })

    it('gaps, repeats and disorder at or below journalN are ignored: those calls are in budget.json already', () => {
      writeFileSync(journalPath(), line(2, call(2)) + line(1, call(1)) + line(1, call(1)) + line(4, call(4)) + line(6, call(6)) + line(7, call(0.7)))
      const l = foldBudgetJournal(dir, ledger({ journalN: 6, spentUsd: 13 }), tz)
      expect(l.journalProblem).toBeUndefined()
      expect(l.spentUsd).toBe(13.7)
      expect(l.journalN).toBe(7)
    })

    it('a lost append heals by itself: 1..k then k+2 with budget.json at k+2 (the failed call k+1 was booked and written)', () => {
      // An append failed at 3 (unwritable, booked in memory), then 4 was appended, budget.json was written at 4 with all
      // four calls, and the prune never ran.
      writeLedger(ledger({ journalN: 4, spentUsd: 10 }))
      writeFileSync(journalPath(), line(1, call(1)) + line(2, call(2)) + line(4, call(4)))
      const l = foldBudgetJournal(dir, ledger({ journalN: 4, spentUsd: 10 }), tz)
      expect(l.journalProblem).toBeUndefined()
      expect(l.spentUsd).toBe(10)
      pruneBudgetJournal(dir)
      expect(existsSync(journalPath())).toBe(false)
    })

    it('the prune leaves a journal with missing lines as it is', () => {
      writeLedger(ledger({ journalN: 1 }))
      const text = line(3, call(0.3)) + line(4, call(0.4))
      writeFileSync(journalPath(), text)
      pruneBudgetJournal(dir)
      expect(journalText()).toBe(text)
    })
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

  describe('an entry for another month than the ledger (the rule: later months roll the ledger forward, earlier months are booked in the ledger\'s month)', () => {
    it('folds an entry of the next month into that month: the ledger rolls first, the old month goes to history', () => {
      writeFileSync(journalPath(), line(1, call(0.1, '2026-12-31T20:00:00.000Z')) + line(2, call(0.2, '2026-12-31T23:30:00.000Z')))
      // 23:30Z on 31 December is 00:30 on 1 January in Stockholm.
      const l = foldBudgetJournal(dir, ledger({ spentUsd: 3 }), tz)
      expect(l.month).toBe('2027-01')
      expect(l.spentUsd).toBe(0.2)
      expect(l.history.at(-1)).toEqual({ month: '2026-12', spentUsd: 3.1, calls: 1 })
      expect(l.journalN).toBe(2)
    })

    it('books an entry of a month before the ledger in the ledger\'s month: the money was spent, and the closed month cannot take it', () => {
      writeFileSync(journalPath(), line(1, call(5, '2026-11-30T10:00:00.000Z')) + line(2, call(0.2)))
      const l = foldBudgetJournal(dir, ledger({ spentUsd: 1 }), tz)
      expect(l.month).toBe('2026-12')
      expect(l.spentUsd).toBe(6.2)
      expect(l.journalN).toBe(2)
      expect(l.history).toEqual([])
    })

    it('a call made just before midnight whose line lands after the first tick of the new month read the journal is not lost', () => {
      // The first January tick read the journal while it was empty and wrote a January budget.json counting nothing.
      writeFileSync(join(dir, 'brain/budget.json'), JSON.stringify(ledger({ month: '2027-01', spentUsd: 0, journalN: 0, history: [{ month: '2026-12', spentUsd: 3, calls: 1 }] })))
      writeFileSync(journalPath(), line(1, call(0.4, '2026-12-31T22:59:59.000Z')))
      const l = readBudgetNow(dir, '2027-01', tz)
      expect(l.spentUsd).toBe(0.4)
      expect(l.journalN).toBe(1)
    })
  })
})

describe('pruneBudgetJournal', () => {
  it('drops the lines the written budget.json already counts and deletes an empty journal', () => {
    let l = ledger({ journalN: 0 })
    l = recordJournaled(l, call(0.1), { dir, timezone: tz })
    l = recordJournaled(l, call(0.2), { dir, timezone: tz })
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

  it('removes a copy a prune that died before its rename left behind', () => {
    writeLedger(ledger({ journalN: 1 }))
    writeFileSync(journalPath(), line(1, call(0.1)) + line(2, call(0.2)))
    writeFileSync(`${journalPath()}.tmp`, 'half a cop')
    pruneBudgetJournal(dir)
    expect(existsSync(`${journalPath()}.tmp`)).toBe(false)
    expect(journalText()).toBe(line(2, call(0.2)))
  })

  it('removes a stale copy even when there is no journal', () => {
    writeFileSync(`${journalPath()}.tmp`, 'x')
    pruneBudgetJournal(dir)
    expect(readdirSync(join(dir, 'brain'))).toEqual([])
  })

  it('does nothing when budget.json has no journalN (v5 off), even if a journal file is there', () => {
    writeLedger(ledger())
    writeFileSync(journalPath(), line(1, call(0.1)))
    pruneBudgetJournal(dir)
    expect(journalText()).toBe(line(1, call(0.1)))
  })
})

describe('readBudgetNow (the guards outside a tick)', () => {
  it('v5 off (no journal file): reads budget.json and rolls it exactly as before, writes nothing', () => {
    const stored = ledger({ spentUsd: 2 })
    writeLedger(stored)
    const before = readFileSync(join(dir, 'brain/budget.json'))
    const l = readBudgetNow(dir, '2026-12', tz)
    expect(l).toEqual(stored)
    expect('journalN' in l).toBe(false)
    expect('journalProblem' in l).toBe(false)
    expect(readFileSync(join(dir, 'brain/budget.json')).equals(before)).toBe(true)
    expect(readdirSync(join(dir, 'brain'))).toEqual(['budget.json'])
    expect(readBudgetNow(dir, '2027-01', tz)).toEqual(rollLedger(stored, '2027-01'))
  })

  it('v5 off with no ledger: an empty month', () => {
    expect(readBudgetNow(dir, '2026-12', tz)).toEqual(BudgetLedger.parse({ month: '2026-12' }))
  })

  it('v5 off with a torn budget.json and no journal: an empty month, as before', () => {
    writeFileSync(join(dir, 'brain/budget.json'), '{"month": "2026-12", "spe')
    expect(readBudgetNow(dir, '2026-12', tz)).toEqual(BudgetLedger.parse({ month: '2026-12' }))
  })

  it('folds a journal file whenever it exists, even with v5 off or a config that does not parse', () => {
    writeLedger(ledger({ spentUsd: 2, journalN: 0 }))
    writeFileSync(journalPath(), line(1, call(5)))
    expect(readBudgetNow(dir, '2026-12', tz).spentUsd).toBe(7)
    writeFileSync(join(dir, 'mind/config.json'), '{"v5": {"on": tru')
    const l = readBudgetNow(dir, '2026-12', tz)
    expect(l.spentUsd).toBe(7)
    expect(l.journalN).toBe(1)
    expect(foldBudgetJournal(dir, ledger({ spentUsd: 2, journalN: 0 }), tz).spentUsd).toBe(7)
  })

  it('v5 on: a budget.json that exists but does not parse stops the guard (never read as $0)', () => {
    v5On()
    writeFileSync(join(dir, 'brain/budget.json'), '{"month": "2026-12", "spe')
    const l = readBudgetNow(dir, '2026-12', tz)
    expect(l.journalProblem).toBe('unreadable')
    expect(canSpend(l, 0)).toBe(false)
  })

  it('a budget.json that parses but is not a ledger stops the guard under v5 too', () => {
    v5On()
    writeFileSync(join(dir, 'brain/budget.json'), JSON.stringify({ month: 'soon' }))
    expect(readBudgetNow(dir, '2026-12', tz).journalProblem).toBe('unreadable')
  })

  it('a torn budget.json with a mind/config.json that does not parse stops the guard, even with no journal', () => {
    writeFileSync(join(dir, 'brain/budget.json'), '{"month": "2026-12", "spe')
    writeFileSync(join(dir, 'mind/config.json'), '{"v5": {"on": tr')
    expect(readBudgetNow(dir, '2026-12', tz).journalProblem).toBe('unreadable')
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: 'yes' } }))
    expect(readBudgetNow(dir, '2026-12', tz).journalProblem).toBe('unreadable')
  })

  it('a torn budget.json with a config that reads and has v5 off is an empty month, as before', () => {
    writeFileSync(join(dir, 'brain/budget.json'), '{')
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    expect(readBudgetNow(dir, '2026-12', tz)).toEqual(BudgetLedger.parse({ month: '2026-12' }))
  })

  it('a torn budget.json with a journal file there stops the guard, whatever the config says', () => {
    writeFileSync(join(dir, 'brain/budget.json'), '{')
    writeFileSync(journalPath(), line(1, call(0.1)))
    expect(readBudgetNow(dir, '2026-12', tz).journalProblem).toBe('unreadable')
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
