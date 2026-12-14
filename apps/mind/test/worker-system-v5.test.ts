import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createWorkerComplete } from '../src/builds/complete.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { buildSystem } from '../src/prompts.ts'
import { closedBlock, powersBlock } from '../src/proposals/purpose.ts'
import type { TickDeps } from '../src/tick/context.ts'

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
  const { complete } = createWorkerComplete({ dir, llm, nowMs: Date.parse('2026-11-03T09:00:00Z') })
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
  it("has the purpose and the v5 blocks with v5 on, as the tick's prompt has", async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true } }))
    const system = await systemOf()
    expect(system).toBe(buildSystem({ seed: SEED, page: PAGE, v5: { blocks: [closedBlock(), powersBlock({ deps: {} as TickDeps, dir })] } }))
    expect(system).toContain('## Your purpose')
    expect(system).not.toContain('nobody gives you goals')
    expect(system).not.toBe(v4)
  })
})
