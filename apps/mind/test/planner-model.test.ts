import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { BudgetLedger, TickLine } from '@forkling/schema'
import { costUsd, CREATIVE_FALLBACK_USD, effectiveCapUsd, estimateCallUsd, estimateTokens } from '../src/budget.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { DECIDE_MAX_TOKENS } from '../src/tick/ask.ts'
import { createTick } from '../src/tick/create.ts'
import { think } from '../src/tick/think.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * Roman's test (14 December 2026): under v5, `plannerModel: 'claude-sonnet-5-5'` in `mind/config.json` runs the morning plan, and
 * only the morning plan, on Sonnet 5.5. Off by default; v5 off, or v5 on with the default, sends the request it always sent.
 */
const cat = loadSpecies('cat')
const USAGE = { input: 3000, cacheRead: 4000, cacheWrite: 0, output: 2000 }
const NOW = '2026-12-16T13:00:00Z'

let dir: string
let seen: LlmRequest[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-planner-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
  seen = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const llm: LlmClient = {
  ...noBatch,
  complete: async <T,>(request: LlmRequest) => {
    seen.push(request)
    return { parsed: {} as T, stopReason: 'end_turn' as const, usage: USAGE }
  },
}
const config = (c: Record<string, unknown>) => writeFileSync(join(dir, 'mind/config.json'), JSON.stringify(c))
const newTick = () => createTick(dir, { now: new Date(NOW), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
/** Leaves `left` dollars under the effective cap (the sample world's credits counted). */
const leave = (left: number) => {
  const t = newTick()
  mkdirSync(join(dir, 'brain'), { recursive: true })
  writeFileSync(join(dir, 'brain/budget.json'), JSON.stringify(BudgetLedger.parse({ month: t.budget.month, capUsd: t.budget.capUsd, serverUsd: t.budget.serverUsd, spentUsd: effectiveCapUsd(t.budget, t.credits) - left })))
}
async function thinkAs(kind: 'morning' | 'decide') {
  const t = newTick()
  t.thinkKind = kind
  const before = t.budget.spentUsd
  await think(t)
  return { t, request: seen[0]!, spent: t.budget.spentUsd - before }
}
const slim = (r: LlmRequest) => ({ ...r, schema: z.toJSONSchema(r.schema) })

describe('the planner model (v5, mind/config.json plannerModel)', () => {
  it('runs the morning plan on Sonnet at medium effort, with thinking left on and the output limit unchanged', async () => {
    config({ v5: { on: true }, plannerModel: 'claude-sonnet-5-5' })
    const { request } = await thinkAs('morning')
    expect(request).toMatchObject({ kind: 'morning', model: 'claude-sonnet-5-5', effort: 'medium', maxTokens: DECIDE_MAX_TOKENS })
    expect(request.thinking).toBeUndefined()
  })

  it('estimates and books it at Sonnet\'s price, and the tick log names Sonnet', async () => {
    config({ v5: { on: true }, plannerModel: 'claude-sonnet-5-5' })
    const { t, request, spent } = await thinkAs('morning')
    expect(spent).toBeCloseTo(costUsd('claude-sonnet-5-5', USAGE), 10)
    expect(t.calls.at(-1)).toMatchObject({ kind: 'morning', model: 'claude-sonnet-5-5', usd: costUsd('claude-sonnet-5-5', USAGE) })
    expect(t.attempts.at(-1)).toMatchObject({ kind: 'morning', model: 'claude-sonnet-5-5', ok: true })
    // The guard's estimate before the call is Sonnet's, too: what the dry run prints.
    expect(t.prompt).toMatchObject({ model: 'claude-sonnet-5-5' })
    expect(t.prompt!.maxUsd).toBeCloseTo(estimateCallUsd('claude-sonnet-5-5', estimateTokens(request.system) + estimateTokens(request.user), DECIDE_MAX_TOKENS), 10)
  })

  it('stays on Sonnet a cent outside the threshold', async () => {
    config({ v5: { on: true }, plannerModel: 'claude-sonnet-5-5' })
    leave(CREATIVE_FALLBACK_USD + 0.01)
    expect((await thinkAs('morning')).request.model).toBe('claude-sonnet-5-5')
  })

  it('falls back to Haiku within $1.50 of the effective cap, as the creative calls do', async () => {
    config({ v5: { on: true }, plannerModel: 'claude-sonnet-5-5' })
    leave(CREATIVE_FALLBACK_USD)
    const { request, spent } = await thinkAs('morning')
    expect(request.model).toBe('claude-haiku-5-5')
    expect(spent).toBeCloseTo(costUsd('claude-haiku-5-5', USAGE), 10)
  })

  it('leaves a decide call on Haiku', async () => {
    config({ v5: { on: true }, plannerModel: 'claude-sonnet-5-5' })
    expect((await thinkAs('decide')).request.model).toBe('claude-haiku-5-5')
  })

  it('does nothing while v5 is off: the same request as without the switch', async () => {
    config({ v5: { on: false } })
    const plain = slim((await thinkAs('morning')).request)
    seen = []
    config({ v5: { on: false }, plannerModel: 'claude-sonnet-5-5' })
    const switched = slim((await thinkAs('morning')).request)
    expect(plain.model).toBe('claude-haiku-5-5')
    expect(JSON.stringify(switched)).toBe(JSON.stringify(plain))
  })

  it('v5 on with the default sends the same request as before, and the switch changes only the model', async () => {
    config({ v5: { on: true } })
    const plain = slim((await thinkAs('morning')).request)
    seen = []
    config({ v5: { on: true }, plannerModel: 'claude-haiku-5-5' })
    const named = slim((await thinkAs('morning')).request)
    seen = []
    config({ v5: { on: true }, plannerModel: 'claude-sonnet-5-5' })
    const sonnet = slim((await thinkAs('morning')).request)
    expect(plain.model).toBe('claude-haiku-5-5')
    expect(JSON.stringify(named)).toBe(JSON.stringify(plain))
    // The prompt text is the same on either model.
    expect(JSON.stringify({ ...sonnet, model: 'claude-haiku-5-5' })).toBe(JSON.stringify(plain))
  })
})

describe('the tick log says what the prompt cache did (v5 only)', () => {
  it('records cache reads and writes on a call under v5', async () => {
    config({ v5: { on: true } })
    const { t } = await thinkAs('morning')
    expect(t.attempts.at(-1)).toEqual({ kind: 'morning', model: 'claude-haiku-5-5', usd: costUsd('claude-haiku-5-5', USAGE), ok: true, cacheRead: 4000, cacheWrite: 0 })
    expect(TickLine.shape.calls.element.parse(t.attempts.at(-1))).toEqual(t.attempts.at(-1))
  })

  it('writes the call record as before while v5 is off', async () => {
    config({ v5: { on: false } })
    const { t } = await thinkAs('morning')
    expect(t.attempts.at(-1)).toEqual({ kind: 'morning', model: 'claude-haiku-5-5', usd: costUsd('claude-haiku-5-5', USAGE), ok: true })
  })
})
