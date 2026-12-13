import { describe, expect, it } from 'vitest'
import { BudgetLedger, Health } from '../src/index.ts'

describe('BudgetLedger.journalN and journalProblem (lane C, the budget journal)', () => {
  it('are absent from a ledger that never had them (v5 off)', () => {
    const l = BudgetLedger.parse({ month: '2026-12' })
    expect('journalN' in l).toBe(false)
    expect('journalProblem' in l).toBe(false)
  })

  it('read back as written', () => {
    const l = BudgetLedger.parse({ month: '2026-12', journalN: 7, journalProblem: 'too long' })
    expect(l.journalN).toBe(7)
    expect(l.journalProblem).toBe('too long')
  })

  it('refuse a negative or fractional number and an unknown problem', () => {
    expect(BudgetLedger.safeParse({ month: '2026-12', journalN: -1 }).success).toBe(false)
    expect(BudgetLedger.safeParse({ month: '2026-12', journalN: 1.5 }).success).toBe(false)
    expect(BudgetLedger.safeParse({ month: '2026-12', journalProblem: 'fine' }).success).toBe(false)
  })

  it('health spend.journal takes the same three problems', () => {
    const spend = Health.shape.spend
    expect(spend.safeParse({ monthUsd: 1, capUsd: 15, paceUsd: 1, journal: 'unwritable' }).success).toBe(true)
    expect(spend.safeParse({ monthUsd: 1, capUsd: 15, paceUsd: 1, journal: 'odd' }).success).toBe(false)
  })
})
