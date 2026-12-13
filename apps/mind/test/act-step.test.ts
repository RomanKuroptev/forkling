import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, Proposal } from '@forkling/schema'
import { actQueueCommit, actQueueStep, type ActQueueSeam } from '../src/acts/step.ts'
import type { IssueClient } from '../src/issues-types.ts'
import type { LlmClient } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { createTick } from '../src/tick/create.ts'
import type { GitRunner } from '../src/tick/git.ts'
import { V5_WORK } from '../src/tick/v5-seams.ts'
import { readPowers } from '../src/world.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const llm: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'refusal', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }
const NOW = '2026-12-12T10:00:00.000Z'

const issues: IssueClient = {
  openIssue: async () => {
    throw new Error('not in this test')
  },
  lockIssue: async () => undefined,
  readIssue: async () => {
    throw new Error('not in this test')
  },
  comment: async () => ({ id: 1 }),
  pinned: async () => ({ number: 1 }),
} as unknown as IssueClient

const seam = (commits: string[] = []): ActQueueSeam => ({
  commit: async (m) => (commits.push(m), { sha: 'a'.repeat(40) }),
  repoUrl: 'https://github.com/owner/world',
  owner: 'owner',
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'act-step-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
  // A running trial with a granted adapter and no power yet: a queue run grants it (syncPowersStep), which shows the queue ran.
  const p = Proposal.parse({
    id: 'jam',
    title: 'Try jam',
    want: 'I want to try a thing.',
    need: 'One fake account.',
    risk: 'Small.',
    measure: 'Acts sent, counted by the engine.',
    facts: [{ claim: 'The page says so.', url: 'https://example.com/a', quote: 'the page says so plainly', main: true }],
    needs: ['fake'],
    granted: ['fake'],
    state: 'trial',
    checks: 1,
    issue: 3,
    createdAt: '2026-12-01T10:00:00.000Z',
    trial: { startedOn: '2026-12-03', endsOn: '2027-01-02' },
  })
  writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(p))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const deps = (iso: string, over: Record<string, unknown> = {}) => ({ now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, ...over })
const ran = () => readPowers(dir).some((p) => p.proposal === 'jam')

describe('the act queue in the loop (lane C, C.md "the queue")', () => {
  it('is the last V5_WORK step', () => {
    expect(V5_WORK.at(-1)).toBe(actQueueStep)
  })

  it('runs only where the server loop gave it `actQueue` and an issue client', async () => {
    await actQueueStep(createTick(dir, deps(NOW, { issues })))
    expect(ran()).toBe(false)
    await actQueueStep(createTick(dir, deps(NOW, { actQueue: seam() })))
    expect(ran()).toBe(false)
    await actQueueStep(createTick(dir, deps(NOW, { issues, actQueue: seam(), dryRun: true })))
    expect(ran()).toBe(false)
    await actQueueStep(createTick(dir, deps(NOW, { issues, actQueue: seam() })))
    expect(ran()).toBe(true)
  })

  it('runs at most once in 5 minutes, on the poll clock kept with the tick', async () => {
    const t = createTick(dir, deps(NOW, { issues, actQueue: seam() }))
    await actQueueStep(t)
    expect(ran()).toBe(true)
    writeFileSync(join(dir, 'mind/powers.json'), '[]\n')
    await actQueueStep(t)
    expect(ran()).toBe(false)
  })

  it('never runs while v5 is off, through the real tick', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    await runTick(dir, deps(NOW, { issues, actQueue: seam() }))
    expect(existsSync(join(dir, 'mind/powers.json')) ? readPowers(dir) : []).toEqual([])
  })

  it('runs in the real tick with v5 on, and the Actions tick (no seam) never runs it', async () => {
    await runTick(dir, deps(NOW, { issues }))
    expect(ran()).toBe(false)
    await runTick(dir, deps(NOW, { issues, actQueue: seam() }))
    expect(ran()).toBe(true)
  })

  it('a queue that throws is a note, never a crash, and the next poll tries again', async () => {
    rmSync(join(dir, 'acts'), { recursive: true, force: true })
    writeFileSync(join(dir, 'acts'), 'not a folder')
    const t = createTick(dir, deps(NOW, { issues, actQueue: seam() }))
    await actQueueStep(t)
    expect(t.notes.some((n) => n.startsWith('acts: the queue stopped'))).toBe(true)
  })
})

describe('actQueueCommit: `sending` is pushed before any send', () => {
  const git = (outcomes: Record<string, number>, head = 'b'.repeat(40), o: { upstream?: string; status?: string } = {}): GitRunner & { calls: string[][] } => {
    const calls: string[][] = []
    const run = (async (args: readonly string[]) => {
      calls.push([...args])
      if (args[0] === 'rev-parse') return { code: 0, stdout: `${args[1] === '@{u}' ? (o.upstream ?? head) : head}\n` }
      if (args[0] === 'status') return { code: 0, stdout: o.status ?? '' }
      if (args[0] === 'diff') return { code: 1, stdout: '' }
      return { code: outcomes[args[0]!] ?? 0, stdout: '' }
    }) as GitRunner & { calls: string[][] }
    run.calls = calls
    return run
  }

  it('returns the pushed head', async () => {
    const g = git({})
    expect(await actQueueCommit(g)('act: sending jam-1')).toEqual({ sha: 'b'.repeat(40) })
    expect(g.calls.some((c) => c[0] === 'push')).toBe(true)
  })

  it('throws when the push fails, so nothing is sent', async () => {
    await expect(actQueueCommit(git({ push: 1 }))('act: sending jam-1')).rejects.toThrow(/not pushed/)
  })

  it('throws when act files are still uncommitted after the push (a git add that failed under a held index.lock)', async () => {
    await expect(actQueueCommit(git({}, 'b'.repeat(40), { status: ' M acts/jam-1.json\n' }))('act: sending jam-1')).rejects.toThrow(/uncommitted/)
  })

  it('throws when the head is not the remote head', async () => {
    await expect(actQueueCommit(git({}, 'b'.repeat(40), { upstream: 'c'.repeat(40) }))('act: sending jam-1')).rejects.toThrow(/not the remote head/)
  })

  it('throws when there is no head to name', async () => {
    await expect(actQueueCommit(git({}, 'not a sha'))('act: sending jam-1')).rejects.toThrow(/no head/)
  })
})

describe('serve.ts', () => {
  it('builds the seam only with git, issues and the repo, and recovers acts left sending before the first tick', () => {
    const serve = readFileSync(new URL('../src/serve.ts', import.meta.url), 'utf8')
    expect(serve).toMatch(/const actQueue: ActQueueSeam \| null = git && issues && repo \?/)
    expect(serve.indexOf('recoverActs(dir)')).toBeLessThan(serve.indexOf('const loop = createLoop('))
    expect(serve).toMatch(/\.\.\.\(actQueue \? \{ actQueue \} : \{\}\)/)
  })
})
