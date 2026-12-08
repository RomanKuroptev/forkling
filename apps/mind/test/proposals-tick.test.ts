import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseProposal } from '@forkling/schema'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const keep = { thought: 'Nothing.', longGoal: null, dropLongGoal: false, plan: null, planReason: null, stayUpLate: null }
const llm: LlmClient = {
  ...noBatch,
  async complete<T>(_req: LlmRequest<T>) {
    return { parsed: keep as T, stopReason: 'end_turn', usage: { input: 800, cacheRead: 0, cacheWrite: 0, output: 200 } }
  },
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-proposals-'))
  cpSync(sampleWorldDir('day-7'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const waiting = () => parseProposal(readFileSync(join(dir, 'proposals/tiny-prints.md'), 'utf8'))!
const tick = (iso: string) => runTick(dir, { now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })

describe('the proposal clock in a tick (decided 3.2.7)', () => {
  it('makes a proposal with no label after 7 days later, and writes it with the tick', async () => {
    // tiny-prints was sent on 15 December at 10:00 Stockholm time.
    await tick('2026-12-22T08:00:00Z')
    expect(waiting().state).toBe('waiting')
    const out = await tick('2026-12-22T09:30:00Z')
    expect(waiting()).toMatchObject({ state: 'later', answeredAt: '2026-12-22T09:00:00.000Z' })
    expect(out.written).toContain('proposals/tiny-prints.md')
    expect(readFileSync(join(dir, 'memory/stream/2026-12-22.jsonl'), 'utf8')).toContain('no answer in 7 days')
  })

  it('does nothing while v5 is off', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    const before = readFileSync(join(dir, 'proposals/tiny-prints.md'), 'utf8')
    const out = await tick('2026-12-23T09:30:00Z')
    expect(readFileSync(join(dir, 'proposals/tiny-prints.md'), 'utf8')).toBe(before)
    expect(out.written.some((p) => p.startsWith('proposals/'))).toBe(false)
  })

  it('writes nothing in a dry run', async () => {
    const before = readFileSync(join(dir, 'proposals/tiny-prints.md'), 'utf8')
    await runTick(dir, { now: new Date('2026-12-23T09:30:00Z'), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, dryRun: true })
    expect(readFileSync(join(dir, 'proposals/tiny-prints.md'), 'utf8')).toBe(before)
  })
})

describe('the plan check sees the quest while v5 is on', () => {
  const step = (verb: string, target: string | null, minutes: number) => ({ verb, target, reason: 'Because I want to.', minutes, wantId: null, deep: null, size: null, plain: null, proposal: null, kind: null, query: null })
  const planning = (plan: unknown[]): LlmClient => ({
    ...noBatch,
    async complete<T>(_req: LlmRequest<T>) {
      return { parsed: { ...keep, plan, planReason: 'A plan.' } as T, stopReason: 'end_turn', usage: { input: 800, cacheRead: 0, cacheWrite: 0, output: 200 } }
    },
  })
  it('turns down a new proposal while one waits for Roman, with the reason', async () => {
    const plan = [step('propose', 'Another idea entirely', 40), step('rest', null, 30), step('wander', 'puzzles', 30)]
    const out = await runTick(dir, { now: new Date('2026-12-16T13:00:00Z'), llm: planning(plan), pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    expect(out.notes.join('\n')).toMatch(/waiting for Roman, and one proposal waits at a time/)
  })
})
