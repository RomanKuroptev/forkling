import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetLedger, type BudgetCall } from '@forkling/schema'

// A full disk: Linux writes what fits and returns the count without throwing. `mode` picks what the next write does.
const fake = vi.hoisted(() => ({ mode: 'real' as 'real' | 'half-then-zero' | 'half-then-throw', calls: 0 }))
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
  return { ...real, default: { ...real, writeSync }, writeSync }
})

const { BUDGET_JOURNAL, canSpend, foldBudgetJournal, readBudgetJournal, recordJournaled, writeAllSync } = await import('../src/budget.ts')

const tz = 'Europe/Stockholm'
const call = (usd: number): BudgetCall => ({ at: '2026-12-10T10:00:00.000Z', kind: 'decide', model: 'claude-haiku-5-5', input: 100, cacheRead: 0, cacheWrite: 0, output: 10, usd })
const line = (n: number, c: BudgetCall) => JSON.stringify({ n, call: c }) + '\n'

let dir: string
beforeEach(() => {
  fake.mode = 'real'
  fake.calls = 0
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
      const l = recordJournaled(recordJournaled(start, call(5), null), call(2), { dir })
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
