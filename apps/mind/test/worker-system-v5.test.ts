import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createWorkerComplete } from '../src/builds/complete.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { buildSystem } from '../src/prompts.ts'
import { closedBlock, powersBlock } from '../src/proposals/purpose.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { MindState } from '@forkling/schema'
import { PRICES } from '@forkling/sim'
import { WANDER_SEARCH } from '../src/prompts/system.ts'

/**
 * A build worker's calls (a full tinker, an expand, a found) carry the system prompt the worker builds itself. Under v5 that prompt has
 * the purpose and the lanes' blocks, like the tick's; with v5 off it is the v4 prompt byte for byte.
 */

const SEED = 'I am a small thing that likes the sea.'
const PAGE = 'Rest when the fog comes in.'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worker-system-'))
  mkdirSync(join(dir, 'self'), { recursive: true })
  mkdirSync(join(dir, 'mind'), { recursive: true })
  writeFileSync(join(dir, 'self/seed.md'), SEED)
  writeFileSync(join(dir, 'self/page.md'), PAGE)
  // Under v5 a worker call is made only while Merge is awake, and that is read from forkling.json (09:00 UTC is mid-morning).
  writeFileSync(join(dir, 'forkling.json'), readFileSync(fileURLToPath(new URL('../../../templates/merge/forkling.json', import.meta.url)), 'utf8'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function systemOf(): Promise<string> {
  const seen: LlmRequest[] = []
  const llm = {
    async complete(req: LlmRequest) {
      seen.push(req)
      return { parsed: { ok: 'x' }, usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 }, stopReason: 'end_turn' }
    },
  } as unknown as LlmClient
  const { complete } = createWorkerComplete({ dir, llm, nowMs: Date.parse('2026-11-03T09:00:00Z'), job: 'tinker-test' })
  await complete('tinker', 'claude-sonnet-5-5', 'make something', z.object({ ok: z.string() }), 100)
  return seen[0]!.system
}

describe("a build worker's system prompt", () => {
  const v4 = buildSystem({ seed: SEED, page: PAGE })

  it('is the v4 prompt byte for byte with no config', async () => {
    expect(await systemOf()).toBe(v4)
  })
  it('is the v4 prompt byte for byte with v5 off', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    expect(await systemOf()).toBe(v4)
  })
  it('has the purpose and what stays closed with v5 on, and no powers block: the worker drafts no act, and a block that can be false is worse than none', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
    // A power is granted: the worker knows no adapters, so its powers block would say "No power ... is granted to you yet".
    writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify([{ adapter: 'fake', state: 'trial', proposal: 'enter-the-pocket-jam', grantedAt: '2026-11-01T09:00:00.000Z' }]))
    const system = await systemOf()
    expect(system).toBe(buildSystem({ seed: SEED, page: PAGE, prices: PRICES, v5: { blocks: [closedBlock()] } }))
    expect(system).toContain('## Your purpose')
    expect(system).toContain('## What stays closed')
    expect(system).not.toContain(powersBlock({ deps: {} as TickDeps, dir }).title)
    expect(system).not.toMatch(/No power .* is granted to you yet/)
    expect(system).not.toContain('nobody gives you goals')
    // The worker cannot search, so its wander line never says it can.
    expect(system).not.toContain(WANDER_SEARCH)
    expect(system).not.toBe(v4)
  })
  it('shows the prices in force after a Sunday, as the tick does', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
    writeFileSync(join(dir, 'mind/state.json'), JSON.stringify(MindState.parse({ prices: { ...PRICES, propose: 120, proposeMap: 46, fullWork: 180 } })))
    const system = await systemOf()
    const live = { ...PRICES, propose: 120, proposeMap: 46, fullWork: 180 }
    expect(system).toBe(buildSystem({ seed: SEED, page: PAGE, prices: live, v5: { blocks: [closedBlock()] } }))
    expect(system).toContain('Costs 120 points; a revision of your map costs 46.')
    expect(system).toContain('A full work costs 180 points')
    expect(system).not.toContain('Costs 160 points')
  })
  it('keeps the starting prices when the state does not read, and with v5 off whatever the state says', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
    writeFileSync(join(dir, 'mind/state.json'), '{ not json')
    expect(await systemOf()).toBe(buildSystem({ seed: SEED, page: PAGE, v5: { blocks: [closedBlock()] } }))
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    writeFileSync(join(dir, 'mind/state.json'), JSON.stringify(MindState.parse({ prices: { ...PRICES, fullWork: 180 } })))
    expect(await systemOf()).toBe(v4)
  })
})
