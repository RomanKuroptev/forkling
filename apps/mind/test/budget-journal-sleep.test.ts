import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetLedger, Forkling, MindState, type SleepRewriteAnswer } from '@forkling/schema'
import { sleepWindow } from '@forkling/sim'
import { BUDGET_JOURNAL } from '../src/budget.ts'
import type { BatchOutcome, LlmClient } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { appendStream } from '../src/stream.ts'
import { runTick } from '../src/tick.ts'

/**
 * The sleep rewrite's batch is booked once, by its batch id, under v5: a crash after its cost reached the journal and budget.json but
 * before `mind/state.json` (which still names the batch) is written must not book it again on the next tick.
 */

const faults = vi.hoisted(() => ({ throwOnWrite: null as string | null }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const writeFileSync = ((path: Parameters<typeof real.writeFileSync>[0], ...rest: unknown[]) => {
    if (faults.throwOnWrite && String(path).replace(/\\/g, '/').endsWith(faults.throwOnWrite)) throw new Error(`crash before ${faults.throwOnWrite}`)
    return (real.writeFileSync as (...a: unknown[]) => void)(path, ...rest)
  }) as typeof real.writeFileSync
  return { ...real, default: { ...real, writeFileSync }, writeFileSync }
})

const templates = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const cat = loadSpecies('cat')
const DAY = '2026-11-03'
const usage = { input: 20_000, cacheRead: 0, cacheWrite: 0, output: 3_000 }

let dir: string
const file = (rel: string) => join(dir, rel)
const json = (rel: string) => JSON.parse(readFileSync(file(rel), 'utf8'))
const bedMs = () => {
  const f = Forkling.parse(json('forkling.json'))
  return sleepWindow(DAY, f.seed, f.timezone).bedMs
}

beforeEach(() => {
  faults.throwOnWrite = null
  dir = mkdtempSync(join(tmpdir(), 'journal-sleep-'))
  copyFileSync(join(templates, 'forkling.json'), file('forkling.json'))
  appendStream(dir, DAY, [{ at: '2026-11-03T09:00:00Z', kind: 'made', text: 'Kept a souvenir about fog.' }])
  mkdirSync(file('mind'), { recursive: true })
  writeFileSync(file('mind/state.json'), JSON.stringify(MindState.parse({ lastPlanDate: DAY })))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const answer: SleepRewriteAnswer = {
  diary: { title: 'A foggy day', paragraphs: [{ text: 'I kept a souvenir about fog.', refs: [`${DAY}#1`] }] },
  slots: [{ title: 'Running jokes', text: 'The fog is my landlord.' }],
  beliefOps: [],
  wants: [],
  page: null,
}

function client(outcome: () => BatchOutcome): LlmClient {
  return {
    async complete<T>() {
      return { parsed: null as T | null, stopReason: 'refusal', usage }
    },
    submitBatch: async () => 'batch-1',
    fetchBatch: async () => outcome(),
    cancelBatch: async () => undefined,
  }
}
const deps = (llm: LlmClient, now: number) => ({ now: new Date(now), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
const sleepCalls = () => BudgetLedger.parse(json('brain/budget.json')).byKind.sleep?.calls ?? 0

describe('the sleep batch is booked once (v5 on)', () => {
  it('a crash before mind/state.json after the batch was collected: the next tick writes the diary but does not book the batch again', async () => {
    writeFileSync(file('mind/config.json'), JSON.stringify({ v5: { on: true } }))
    let outcome: BatchOutcome = { status: 'pending' }
    const llm = client(() => outcome)
    const night = bedMs() + 10 * 60_000
    await runTick(dir, deps(llm, night))
    expect(MindState.parse(json('mind/state.json')).sleepRewrite).toMatchObject({ id: 'batch-1' })

    outcome = { status: 'done', parsed: answer, usage }
    faults.throwOnWrite = 'mind/state.json'
    await expect(runTick(dir, deps(llm, night + 6 * 60_000))).rejects.toThrow(/crash before/)
    faults.throwOnWrite = null
    // The state still names the batch, so the next tick collects it again.
    expect(MindState.parse(json('mind/state.json')).sleepRewrite).toMatchObject({ id: 'batch-1' })

    await runTick(dir, deps(llm, night + 12 * 60_000))
    await runTick(dir, deps(llm, night + 18 * 60_000))
    expect(sleepCalls()).toBe(1)
    expect(MindState.parse(json('mind/state.json')).sleepRewrite).toBeNull()
    expect(readFileSync(file(`journal/${DAY}.md`), 'utf8')).toContain('I kept a souvenir about fog.')
    expect(existsSync(file(BUDGET_JOURNAL))).toBe(false)
  })

  it('with v5 off the booked call carries no batch id (byte for byte as before)', async () => {
    let outcome: BatchOutcome = { status: 'pending' }
    const llm = client(() => outcome)
    const night = bedMs() + 10 * 60_000
    await runTick(dir, deps(llm, night))
    outcome = { status: 'done', parsed: answer, usage }
    await runTick(dir, deps(llm, night + 6 * 60_000))
    expect(sleepCalls()).toBe(1)
    expect(json('brain/budget.json').calls.every((c: Record<string, unknown>) => !('batch' in c))).toBe(true)
  })
})
