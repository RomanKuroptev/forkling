import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Forkling, MindState } from '@forkling/schema'
import { sleepWindow } from '@forkling/sim'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { appendStream } from '../src/stream.ts'
import { runTick } from '../src/tick.ts'

/** Lane F, slice 7 (decided 8.9): under v5 no model is called at night except the sleep rewrite, even with a review due. */

const templates = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const cat = loadSpecies('cat')
const DAY = '2026-12-16'
const usage = { input: 20_000, cacheRead: 0, cacheWrite: 0, output: 3_000 }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'night-v5-'))
  copyFileSync(join(templates, 'forkling.json'), join(dir, 'forkling.json'))
  const f = JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8'))
  // Day one is 8 days ago, so the 3-day review is due (there is no long goal and no review yet).
  writeFileSync(join(dir, 'forkling.json'), JSON.stringify({ ...f, dayOne: '2026-12-08' }))
  mkdirSync(join(dir, 'mind'), { recursive: true })
  writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
  writeFileSync(join(dir, 'mind/state.json'), JSON.stringify(MindState.parse({ lastPlanDate: DAY })))
  appendStream(dir, DAY, [{ at: `${DAY}T09:00:00Z`, kind: 'made', text: 'Kept a souvenir about fog.' }])
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('nothing is called at night under v5', () => {
  it('a due 3-day review waits for the morning; only the sleep batch goes out', async () => {
    const f = Forkling.parse(JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')))
    const window = sleepWindow(DAY, f.seed, f.timezone)
    const completed: LlmRequest[] = []
    const batches: LlmRequest[] = []
    const llm: LlmClient = {
      async complete<T>(req: LlmRequest<T>) {
        completed.push(req)
        return { parsed: null as T | null, stopReason: 'refusal', usage }
      },
      async submitBatch(req) {
        batches.push(req)
        return 'batch-1'
      },
      async fetchBatch() {
        return { status: 'pending' }
      },
      async cancelBatch() {},
    }
    const night = window.bedMs + 10 * 60_000
    for (let i = 0; i < 4; i++) await runTick(dir, { now: new Date(night + i * 10 * 60_000), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    expect(completed).toEqual([])
    expect(batches.map((b) => b.kind)).toEqual(['sleep'])
  })

  it('the same review is due in the daytime (so the night test means something)', async () => {
    const completed: LlmRequest[] = []
    const llm: LlmClient = {
      async complete<T>(req: LlmRequest<T>) {
        completed.push(req)
        return { parsed: null as T | null, stopReason: 'refusal', usage }
      },
      async submitBatch() {
        return 'b'
      },
      async fetchBatch() {
        return { status: 'pending' }
      },
      async cancelBatch() {},
    }
    await runTick(dir, { now: new Date('2026-12-16T11:00:00Z'), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    expect(completed.map((c) => c.kind)).toContain('goalreview')
  })
})
