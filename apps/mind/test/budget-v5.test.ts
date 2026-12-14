import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BudgetLedger, localDateIn, type Credit } from '@forkling/schema'
import { V5_CALL_KINDS } from '../src/llm.ts'
import { readMoney } from '../src/credits.ts'
import { SAMPLE_WORLDS, sampleClock, sampleNow, sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'
import { questMoney, canSpend, costUsd, CREATIVE_FALLBACK_USD, creativeModel, effectiveCapUsd, guardLedger, modelFor, moneyInUsd, paceUsd, SEARCH_USD, type CapMoney } from '../src/budget.ts'

const ledger = (over: Record<string, unknown> = {}) => BudgetLedger.parse({ month: '2026-12', capUsd: 15, serverUsd: 8, spentUsd: 0, ...over })
const tz = 'Europe/Stockholm'
const c = (kind: Credit['kind'], usd: number, at = '2026-12-10T10:00:00Z'): Credit => ({ at, usd, source: 'roman', note: '', ...(kind ? { kind } : {}) })
const v5 = (credits: Credit[]): CapMoney => ({ credits, timezone: tz, v5: true })

describe('the Opus price (decided 9.2, read from platform.claude.com/docs/en/about-claude/pricing.md on 8 December 2026)', () => {
  it('is $4 in, $20 out, $0.20 a cache read and $5 a cache write per million tokens', () => {
    const m = 1e6
    expect(costUsd('claude-opus-5-5', { input: m, cacheRead: 0, cacheWrite: 0, output: 0 })).toBeCloseTo(4, 10)
    expect(costUsd('claude-opus-5-5', { input: 0, cacheRead: 0, cacheWrite: 0, output: m })).toBeCloseTo(20, 10)
    expect(costUsd('claude-opus-5-5', { input: 0, cacheRead: m, cacheWrite: 0, output: 0 })).toBeCloseTo(0.2, 10)
    expect(costUsd('claude-opus-5-5', { input: 0, cacheRead: 0, cacheWrite: m, output: 0 })).toBeCloseTo(5, 10)
  })
})

describe('the whole price table, as the official list read on 14 December 2026 has it (platform.claude.com/docs/en/about-claude/pricing)', () => {
  const m = 1e6
  const per = (model: 'claude-haiku-5-5' | 'claude-sonnet-5-5' | 'claude-opus-5-5') => [
    costUsd(model, { input: m, cacheRead: 0, cacheWrite: 0, output: 0 }),
    costUsd(model, { input: 0, cacheRead: 0, cacheWrite: m, output: 0 }),
    costUsd(model, { input: 0, cacheRead: m, cacheWrite: 0, output: 0 }),
    costUsd(model, { input: 0, cacheRead: 0, cacheWrite: 0, output: m }),
  ]
  const close = (got: number[], want: number[]) => got.forEach((g, i) => expect(g).toBeCloseTo(want[i]!, 10))

  it('Haiku 5.5 (prompts up to 100,000 tokens): $0.10 in, $0.125 a cache write, $0.01 a cache read, $0.50 out', () => close(per('claude-haiku-5-5'), [0.1, 0.125, 0.01, 0.5]))
  it('Sonnet 5.5: $2 in, $2.50 a cache write, $0.10 a cache read, $10 out', () => close(per('claude-sonnet-5-5'), [2, 2.5, 0.1, 10]))
  it('Opus 5.5: $4 in, $5 a cache write, $0.20 a cache read, $20 out', () => close(per('claude-opus-5-5'), [4, 5, 0.2, 20]))
  it('a web search: $10 per 1,000', () => expect(SEARCH_USD * 1000).toBeCloseTo(10, 10))
})

describe('a search is in the cost (spec v5 2.2.5)', () => {
  it('adds $0.01 a search on top of the tokens', () => {
    const tokens = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 }
    expect(costUsd('claude-haiku-5-5', { ...tokens, searches: 2 })).toBeCloseTo(costUsd('claude-haiku-5-5', tokens) + 2 * SEARCH_USD, 12)
  })

  it('is never halved by the batch discount', () => {
    const tokens = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 }
    expect(costUsd('claude-haiku-5-5', { ...tokens, searches: 1 }, { batch: true })).toBeCloseTo(costUsd('claude-haiku-5-5', tokens) / 2 + SEARCH_USD, 12)
  })
})

describe('the effective cap from the plain list (v5 off, or a reader that missed the time zone)', () => {
  it("is exactly today's for credits from before v5: every one counts, by its UTC month", () => {
    const credits = [c(undefined, 5), c(undefined, 2.5), c(undefined, 2, '2026-11-30T23:30:00Z')]
    expect(effectiveCapUsd(ledger(), credits)).toBe(22.5)
    expect(moneyInUsd(ledger(), credits)).toBe(7.5)
  })

  it('adds at most $20 for earned 350, and never adds spent', () => {
    expect(effectiveCapUsd(ledger(), [c('earned', 350)])).toBe(35)
    expect(effectiveCapUsd(ledger(), [c('earned', 10)])).toBe(15)
    expect(effectiveCapUsd(ledger(), [c('spent', 4)])).toBe(15)
    expect(effectiveCapUsd(ledger(), [c('earned', 30), c('spent', 4)])).toBe(18)
    expect(effectiveCapUsd(ledger(), [c('gift', 5), c('earned', 30)])).toBe(27)
  })
})

describe('the effective cap under v5 (decided 6.4 to 6.6)', () => {
  it('leaves the cap alone when $10 is earned: it pays the rent', () => {
    expect(effectiveCapUsd(ledger(), v5([c('earned', 10)]))).toBe(15)
  })

  it('raises it by $7 when $30 is earned', () => {
    expect(effectiveCapUsd(ledger(), v5([c('earned', 30)]))).toBe(22)
  })

  it('raises it by at most $20 when earned 350 is a typo', () => {
    expect(effectiveCapUsd(ledger(), v5([c('earned', 350)]))).toBe(35)
  })

  it('takes what was spent off the surplus', () => {
    expect(effectiveCapUsd(ledger(), v5([c('earned', 30), c('spent', 4)]))).toBe(18)
  })

  it('adds gifts in full, and a credit from before v5 is a gift', () => {
    expect(effectiveCapUsd(ledger(), v5([c('gift', 5), c(undefined, 2.5), c('earned', 10)]))).toBe(22.5)
  })

  it('counts a credit in the month of its local time in Europe/Stockholm', () => {
    // 23:30 UTC on 30 November is 00:30 on 1 December in Stockholm.
    const lateNovember = c('gift', 5, '2026-11-30T23:30:00Z')
    expect(effectiveCapUsd(ledger(), v5([lateNovember]))).toBe(20)
    expect(effectiveCapUsd(ledger({ month: '2026-11' }), v5([lateNovember]))).toBe(15)
    // With v5 off the old UTC slice stays.
    expect(effectiveCapUsd(ledger(), [lateNovember])).toBe(15)
  })

  it('is the cap every guard reads', () => {
    const money = v5([c('earned', 30)])
    expect(guardLedger(ledger(), money).capUsd).toBe(22)
    expect(canSpend(ledger({ spentUsd: 21 }), 0.5, money)).toBe(true)
    expect(canSpend(ledger({ spentUsd: 21 }), 0.5, v5([c('earned', 10)]))).toBe(false)
    expect(paceUsd(ledger(), '2026-12-31', money)).toBeCloseTo(22, 10)
    expect(moneyInUsd(ledger(), money)).toBe(7)
    expect(creativeModel(ledger({ spentUsd: 20 }), money)).toBe('claude-sonnet-5-5')
    expect(creativeModel(ledger({ spentUsd: 20 }), v5([]))).toBe('claude-haiku-5-5')
  })

  it('leaves the ledger as it is when there is no money at all', () => {
    const l = ledger()
    expect(guardLedger(l, v5([]))).toBe(l)
  })
})

describe('modelFor (decided 9)', () => {
  const far = ledger({ spentUsd: 1 })
  const near = ledger({ spentUsd: 15 - CREATIVE_FALLBACK_USD })

  it('has a model for every v5 call kind', () => {
    for (const kind of V5_CALL_KINDS) expect(modelFor(kind, far)).toMatch(/^claude-/)
  })

  it('puts scout, propose, trial review, build plan and build review on Opus, and on Sonnet near the cap, never lower', () => {
    for (const kind of ['scout', 'propose', 'trialreview', 'buildplan', 'buildreview'] as const) {
      expect(modelFor(kind, far)).toBe('claude-opus-5-5')
      expect(modelFor(kind, near)).toBe('claude-sonnet-5-5')
      expect(modelFor(kind, ledger({ spentUsd: 15 }))).toBe('claude-sonnet-5-5')
    }
  })

  it('keeps the checks on Sonnet: they never fall back', () => {
    for (const kind of ['factcheck', 'notecheck', 'actcheck'] as const) {
      expect(modelFor(kind, far)).toBe('claude-sonnet-5-5')
      expect(modelFor(kind, near)).toBe('claude-sonnet-5-5')
    }
  })

  it('puts a field note on Sonnet, and on Haiku near the cap', () => {
    expect(modelFor('fieldnote', far)).toBe('claude-sonnet-5-5')
    expect(modelFor('fieldnote', near)).toBe('claude-haiku-5-5')
  })

  it('puts search on Haiku', () => {
    expect(modelFor('search', far)).toBe('claude-haiku-5-5')
    expect(modelFor('search', near)).toBe('claude-haiku-5-5')
  })

  it('puts the morning plan on Haiku, and on Sonnet only by the plannerModel switch, and on Haiku again near the cap', () => {
    expect(modelFor('morning', far)).toBe('claude-haiku-5-5')
    expect(modelFor('morning', far, [], { plannerModel: 'claude-haiku-5-5' })).toBe('claude-haiku-5-5')
    expect(modelFor('morning', far, [], { plannerModel: 'claude-sonnet-5-5' })).toBe('claude-sonnet-5-5')
    expect(modelFor('morning', near, [], { plannerModel: 'claude-sonnet-5-5' })).toBe('claude-haiku-5-5')
    expect(modelFor('morning', ledger({ spentUsd: 15 - CREATIVE_FALLBACK_USD - 0.01 }), [], { plannerModel: 'claude-sonnet-5-5' })).toBe('claude-sonnet-5-5')
    // The threshold is measured from the effective cap, as for every other kind.
    expect(modelFor('morning', near, v5([c('gift', 5)]), { plannerModel: 'claude-sonnet-5-5' })).toBe('claude-sonnet-5-5')
  })

  it('the switch moves no other kind', () => {
    for (const kind of V5_CALL_KINDS) expect(modelFor(kind, far, [], { plannerModel: 'claude-sonnet-5-5' })).toBe(modelFor(kind, far))
  })

  it('measures the threshold from the effective cap', () => {
    expect(modelFor('propose', near, v5([c('earned', 30)]))).toBe('claude-opus-5-5')
    expect(modelFor('propose', near, [c('gift', 5)])).toBe('claude-opus-5-5')
  })
})

describe('readMoney: what every guard reads from a world', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  const world = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'money-'))
    dirs.push(dir)
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, rel, '..'), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    return dir
  }
  const credits = JSON.stringify({ credits: [c('earned', 30)] })

  it('is the plain list with v5 off, with no config, or with a config that does not parse', () => {
    expect(readMoney(world({ 'brain/credits.json': credits }))).toEqual([c('earned', 30)])
    expect(readMoney(world({ 'brain/credits.json': credits, 'mind/config.json': '{"v5":{"on":false}}' }))).toEqual([c('earned', 30)])
    expect(readMoney(world({ 'brain/credits.json': credits, 'mind/config.json': '{"v5":{"on":true},"nope":1}' }))).toEqual([c('earned', 30)])
  })

  it('carries the time zone under v5', () => {
    const dir = world({ 'brain/credits.json': credits, 'mind/config.json': '{"v5":{"on":true}}', 'forkling.json': JSON.stringify({ timezone: tz }) })
    expect(readMoney(dir)).toEqual({ credits: [c('earned', 30)], timezone: tz, v5: true })
    expect(effectiveCapUsd(ledger(), readMoney(dir))).toBe(22)
  })

  it('reads the sample worlds, which are v5 on', () => {
    const money = readMoney(sampleWorldDir('day-20'))
    expect('v5' in money).toBe(true)
  })
})

describe('questMoney: health and now.json say the same (decided 10.1)', () => {
  it("equals the money in each sample world's now.json", () => {
    for (const name of SAMPLE_WORLDS) {
      const money = readMoney(sampleWorldDir(name))
      if (!('v5' in money)) throw new Error(`${name} is not v5 on`)
      const { earnedUsd, rentUsd, ownUsd, giftsUsd, spentUsd, capRaiseUsd } = sampleNow(name).quest!
      const month = localDateIn(money.timezone, Date.parse(sampleClock(name))).slice(0, 7)
      expect(questMoney(money, month), name).toEqual({ earnedUsd, rentUsd, ownUsd, giftsUsd, spentUsd, capRaiseUsd })
      expect(money.timezone, name).toBe('Europe/Stockholm')
    }
  })
})
