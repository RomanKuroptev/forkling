import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BudgetLedger, SessionJob, type BudgetCall } from '@forkling/schema'
import { createBuildWorker } from '../src/build-worker.ts'
import { BUDGET_JOURNAL, catchUpJournal, costUsd, journalSessionCall, readBudgetJournal, readBudgetNow, recordJournaled, resetJournalWriters, type ModelId } from '../src/budget.ts'
import { createProject } from '../src/builds/projects.ts'
import type { Sandbox, SandboxRun } from '../src/builds/sandbox-run.ts'
import { emptyPageResult } from '../src/builds/sandbox-runner.ts'
import { createSessionHandler } from '../src/builds/session-job.ts'
import type { SessionBlock, SessionModel, SessionTurnRequest } from '../src/builds/session.ts'
import type { LlmClient } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import type { GitRunner } from '../src/tick/git.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * Under v5 each paid call of a build session (its turns, the Opus plan and review) is journalled the moment it is booked, so a server
 * that dies mid-session loses none of it, and the result's calls are not booked a second time at settle. A crash is a call that never
 * returns: the session's promise is left hanging, the process's journal state is forgotten, and the next tick starts from the disk.
 */

const NOW = '2026-12-10T13:00:00.000Z'
const MONTH = '2026-12'
const TZ = 'Europe/Stockholm'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])
const PAGE = '<!doctype html><html><head><title>t</title></head><body><canvas></canvas></body></html>'
const cat = loadSpecies('cat')
const llm: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'refusal', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }
const tickDeps = () => ({ now: new Date(NOW), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })

const sandbox: Sandbox = {
  sandboxed: true,
  run: async (): Promise<SandboxRun> => ({ ...emptyPageResult({ loaded: true, rendered: true }), screenshotPng: PNG, sandboxed: true }),
  available: async () => true,
  close: async () => undefined,
}
const use = (name: string, input: unknown = {}): SessionBlock => ({ type: 'tool_use', id: `t-${Math.random().toString(36).slice(2, 8)}`, name, input })
const TURNS: SessionBlock[][] = [[use('write_file', { path: 'index.html', content: PAGE })], [use('write_file', { path: 'main.js', content: 'let x = 1' })], [use('finish', { caption: 'drew the pool', outcome: 'continue' })]]
const never = <T>() => new Promise<T>(() => undefined)

type Point = 'after turn 1' | 'after the plan' | 'after the review' | 'none'

/** The model: a plan, three turns and a review. At `crash` the next call never returns. `truth` is what the calls that came back cost. */
function fakeModel(crash: Point) {
  const requests: SessionTurnRequest[] = []
  let truth = 0
  let turns = 0
  const model: SessionModel = {
    async turn(r) {
      requests.push(r)
      if (crash === 'after the plan' && !r.kind) return never()
      if (crash === 'after turn 1' && !r.kind && turns === 1) return never()
      const usage = r.kind ? { input: 2000, cacheRead: 0, cacheWrite: 0, output: 800 } : { input: 1000, cacheRead: 0, cacheWrite: 0, output: 300 }
      truth += costUsd(r.model as ModelId, usage)
      if (r.kind) return { content: [{ type: 'text', text: r.kind === 'buildplan' ? 'THE PLAN: a pool clock.' : '- Fix the pool size.' }], stopReason: 'end_turn', usage }
      return { content: TURNS[Math.min(turns++, TURNS.length - 1)]!, stopReason: 'tool_use', usage }
    },
  }
  return { model, requests, truth: () => truth }
}

const job = SessionJob.parse({ id: 'session-20261210130000', kind: 'session', requestedAt: NOW, target: 'Tide clock', reason: 'I want the pool to fill with the hours.', pointsInHand: 900 })
/** A git whose every command never returns: the server dies while the session is being committed, after the review. */
const hangingGit: GitRunner = (() => never()) as unknown as GitRunner
const handler = (model: SessionModel, git: GitRunner | null) => createSessionHandler({ model, sandbox, requireSandbox: true, git, now: () => Date.parse(NOW), timezone: TZ })

let dir: string
beforeEach(() => {
  resetJournalWriters()
  dir = mkdtempSync(join(tmpdir(), 'journal-session-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
  // The big work, so the session has a plan before it and a review after it (spec v5 6.3).
  const made = createProject(dir, { name: 'Tide clock', aim: 'a pool clock', now: new Date(NOW) })
  if (!made.ok) throw new Error(made.reason)
  const goals = JSON.parse(readFileSync(join(dir, 'mind/goals.json'), 'utf8')) as Record<string, unknown>
  writeFileSync(join(dir, 'mind/goals.json'), JSON.stringify({ ...goals, long: { text: 'make a clock', reason: 'r', setAt: '2026-12-01T00:00:00Z', reviewedAt: '2026-12-01T00:00:00Z', project: 'tide-clock' } }))
  const state = JSON.parse(readFileSync(join(dir, 'mind/state.json'), 'utf8')) as Record<string, unknown>
  writeFileSync(join(dir, 'mind/state.json'), JSON.stringify({ ...state, allowance: { points: 900, day: '2026-12-10' } }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** What budget.json and the journal on disk count, as the next process would read them. */
const onDisk = () => readBudgetNow(dir, MONTH, TZ)
/** The tick's own calls, which are not the session's. */
const ownUsd = (calls: readonly BudgetCall[]) => calls.filter((c) => c.job === undefined).reduce((sum, c) => sum + c.usd, 0)

describe("a server that dies in a build session loses none of the session's spend (v5)", () => {
  for (const point of ['after the plan', 'after turn 1', 'after the review'] as const) {
    it(`dies ${point}: budget.json and the journal hold exactly what was spent`, async () => {
      const before = onDisk().spentUsd
      const f = fakeModel(point)
      void handler(f.model, point === 'after the review' ? hangingGit : null)(job, { dir, nowMs: Date.parse(NOW) })
      // Let the session run up to the call (or the commit) that never returns.
      for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 5))
      expect(f.requests.some((r) => r.kind === 'buildplan')).toBe(true)
      if (point === 'after the review') expect(f.requests.some((r) => r.kind === 'buildreview')).toBe(true)
      expect(f.truth()).toBeGreaterThan(0)

      // The process is gone: what it knew in memory too. No result file was written.
      resetJournalWriters()
      expect(existsSync(join(dir, `mind/builds/${job.id}.result.json`))).toBe(false)
      expect(onDisk().spentUsd).toBeCloseTo(before + f.truth(), 10)
      expect(onDisk().journalProblem).toBeUndefined()

      // The next tick folds it into budget.json and prunes the journal: still exactly the truth, plus what the tick itself spent.
      const out = await runTick(dir, tickDeps())
      expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls), 10)
      expect(readBudgetJournal(dir).entries).toHaveLength(0)
    })
  }

  it('dies between the result file and the settle: the settle does not book the journalled calls again', async () => {
    const before = onDisk().spentUsd
    const f = fakeModel('none')
    mkdirSync(join(dir, 'mind/builds'), { recursive: true })
    writeFileSync(join(dir, `mind/builds/${job.id}.json`), JSON.stringify(job))
    const worker = createBuildWorker({ dir, now: () => Date.parse(NOW), handlers: { session: handler(f.model, null) } })
    await worker.tick()
    const result = JSON.parse(readFileSync(join(dir, `mind/builds/${job.id}.result.json`), 'utf8')) as { status: string; calls: BudgetCall[] }
    expect(result.status).toBe('done')
    expect(result.calls.map((c) => c.kind)).toEqual(['buildplan', 'session', 'session', 'session', 'buildreview'])
    expect(result.calls.every((c) => c.job === job.id)).toBe(true)
    expect(result.calls.reduce((sum, c) => sum + c.usd, 0)).toBeCloseTo(f.truth(), 10)

    resetJournalWriters()
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth(), 10)
    const out = await runTick(dir, tickDeps())
    // The result was settled in this tick (its calls are in the tick's list) and counted once.
    expect(out.calls.filter((c) => c.job === job.id)).toHaveLength(5)
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls), 10)
    expect(readBudgetJournal(dir).entries).toHaveLength(0)
    // And a second tick does not take it again.
    const again = await runTick(dir, { ...tickDeps(), now: new Date(Date.parse(NOW) + 60_000) })
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls) + ownUsd(again.calls), 10)
  })

  it('with v5 off nothing is journalled: the calls are booked at the settle, as before', async () => {
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    const f = fakeModel('none')
    const out = await handler(f.model, null)(job, { dir, nowMs: Date.parse(NOW) })
    const calls = (out.extra?.calls ?? []) as BudgetCall[]
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((c) => c.job === undefined)).toBe(true)
    expect(existsSync(join(dir, BUDGET_JOURNAL))).toBe(false)
  })
})

describe('two bookers, one journal', () => {
  const call = (usd: number): BudgetCall => ({ at: NOW, kind: 'decide', model: 'claude-haiku-5-5', input: 100, cacheRead: 0, cacheWrite: 0, output: 10, usd })
  const session = (usd: number): BudgetCall => ({ ...call(usd), kind: 'session', job: job.id })
  const journal = () => ({ dir, timezone: TZ })

  it("numbers run without a gap across the tick and the session, and the tick's ledger holds every line it passes", () => {
    let l: BudgetLedger = { ...BudgetLedger.parse({ month: MONTH, capUsd: 15 }), journalN: 0 }
    expect(journalSessionCall(dir, session(0.25))).toBe(true)
    l = recordJournaled(l, call(0.5), journal())
    expect(l).toMatchObject({ journalN: 2, spentUsd: 0.75 })
    expect(journalSessionCall(dir, session(0.125))).toBe(true)
    expect(journalSessionCall(dir, session(0.0625))).toBe(true)
    // Before budget.json is written (writeWorld), the session's lines since are folded in.
    l = catchUpJournal(journal(), l)
    expect(l).toMatchObject({ journalN: 4, spentUsd: 0.9375 })
    const { entries, problem } = readBudgetJournal(dir)
    expect(problem).toBeUndefined()
    expect(entries.map((e) => e.n)).toEqual([1, 2, 3, 4])
    expect(onDisk().spentUsd).toBe(0.9375)
  })

  it('a session numbers after what budget.json on disk counts when the journal was pruned', () => {
    mkdirSync(join(dir, 'brain'), { recursive: true })
    writeFileSync(join(dir, 'brain/budget.json'), JSON.stringify({ ...BudgetLedger.parse({ month: MONTH, capUsd: 15, spentUsd: 2 }), journalN: 41 }))
    expect(journalSessionCall(dir, session(0.5))).toBe(true)
    expect(readBudgetJournal(dir, 41).entries.map((e) => e.n)).toEqual([42])
    expect(onDisk()).toMatchObject({ spentUsd: 2.5, journalN: 42 })
  })

  it('a session never appends to a journal that cannot be trusted; its call is booked at the settle', () => {
    mkdirSync(join(dir, 'brain'), { recursive: true })
    writeFileSync(join(dir, BUDGET_JOURNAL), JSON.stringify({ n: 1, call: call(1) }) + '\n' + JSON.stringify({ n: 3, call: call(1) }) + '\n')
    expect(journalSessionCall(dir, session(0.5))).toBe(false)
    writeFileSync(join(dir, BUDGET_JOURNAL), '')
    writeFileSync(join(dir, 'brain/budget.json'), '{ torn')
    expect(journalSessionCall(dir, session(0.5))).toBe(false)
  })
})
