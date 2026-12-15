import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ExpandJob, FoundJob, Forkling, TinkerJob, type BudgetCall, type JobRequest } from '@forkling/schema'
import { sleepWindow } from '@forkling/sim'
import { createBuildWorker, type BuildHandler } from '../src/build-worker.ts'
import { BUDGET_JOURNAL, costUsd, readBudgetJournal, readBudgetNow, resetJournalWriters } from '../src/budget.ts'
import type { WorkChecker } from '../src/builds/browser-check.ts'
import { createExpandHandler } from '../src/builds/expand-job.ts'
import { createFoundBuildHandler } from '../src/builds/found-build-job.ts'
import type { GithubClient } from '../src/builds/github.ts'
import { createTinkerHandler } from '../src/builds/tinker-job.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { nightWatched } from '../src/fast-forward.ts'
import { runTick } from '../src/tick.ts'
import { whileTreeBusy } from '../src/tree-busy.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * Lane C (decided 17.31, the gate before `v5.on`): the build jobs that are not sessions (expand, the fallback found, a full tinker)
 * follow the session's two rules under v5. Each paid call is in the budget journal the moment it comes back, marked with the job's
 * id, so a server that dies before the result is written loses nothing and the settle books nothing twice. And a job that comes due
 * while Merge is asleep makes no call until the morning. With v5 off a job runs exactly as before: at night too, nothing journalled.
 * A crash is a step that never returns: the handler's promise is left hanging and the next tick starts from the disk.
 */

const NOW = '2026-12-10T13:00:00.000Z'
const NOW_MS = Date.parse(NOW)
const MONTH = '2026-12'
const TZ = 'Europe/Stockholm'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><script src="../../lib/p5.min.js"></script><script>function setup(){createCanvas(480,360)} function draw(){background(20)}</script></body></html>`
const WORK = { meta: { title: 'Tide pool clock', kind: 'art', about: 'A clock that tells the time by how full a pool is.', interest: 'tide pools', sources: [] }, html: HTML }
const USAGE = { input: 20_000, cacheRead: 0, cacheWrite: 0, output: 12_000 }
const cat = loadSpecies('cat')
const never = <T>() => new Promise<T>(() => undefined)

const tinkerJob = TinkerJob.parse({ id: 'tinker-20261210-1300', kind: 'tinker', requestedAt: NOW, idea: 'a clock made of a tide pool', reason: 'I keep coming back to the tide pools.' })
const expandJob = ExpandJob.parse({ id: 'expand-20261210-1300', kind: 'expand', requestedAt: NOW, placeId: 'home', reason: 'The room is full.' })
const foundJob = FoundJob.parse({ id: 'found-20261210-1300', kind: 'found', requestedAt: NOW, requestId: 'lantern-hall' })

/** A model that gives the same work each time, remembers what it was asked, and adds up what its answers cost. */
function fakeLlm() {
  const requests: LlmRequest[] = []
  let truth = 0
  const llm: LlmClient = {
    ...noBatch,
    async complete<T>(req: LlmRequest<T>) {
      requests.push(req)
      truth += costUsd(req.model, USAGE)
      return { parsed: WORK as T, stopReason: 'end_turn', usage: USAGE }
    },
  }
  return { llm, requests, truth: () => truth }
}
/** The tick's own model: it refuses everything, so a tick books only what it must. */
const quiet: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'refusal', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }
const tickDeps = (at = NOW_MS) => ({ now: new Date(at), llm: quiet, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
const checker = (hang = false): WorkChecker => ({
  check: async () => (hang ? never() : { ok: true, reasons: [], thumb: PNG }),
  available: async () => true,
  close: async () => undefined,
})
const github: GithubClient = { openWorkPullRequest: async () => ({ number: 3, url: 'https://github.com/o/r/pull/3' }), dispatchWorkflow: async () => undefined }

let dir: string
let bedMs: number
beforeEach(() => {
  resetJournalWriters()
  dir = mkdtempSync(join(tmpdir(), 'other-jobs-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
  const f = Forkling.parse(JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')))
  bedMs = sleepWindow('2026-12-10', f.seed, f.timezone).bedMs
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const v5Off = () => writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
const tinker = (llm: LlmClient, now: () => number = () => NOW_MS, check = checker()) => createTinkerHandler({ dir, llm, checker: check, github, now })
const queue = (job: JobRequest) => {
  mkdirSync(join(dir, 'mind/builds'), { recursive: true })
  writeFileSync(join(dir, `mind/builds/${job.id}.json`), JSON.stringify(job))
}
const resultOf = (id: string) => JSON.parse(readFileSync(join(dir, `mind/builds/${id}.result.json`), 'utf8')) as { status: string; calls: BudgetCall[] }
/** What budget.json and the journal on disk count, as the next process would read them. */
const onDisk = () => readBudgetNow(dir, MONTH, TZ)
/** The tick's own calls, which are not the job's. */
const ownUsd = (calls: readonly BudgetCall[]) => calls.filter((c) => c.job === undefined).reduce((sum, c) => sum + c.usd, 0)

describe("a server that dies in a build job that is not a session loses none of the job's spend (v5)", () => {
  it('dies after the call and before the result is written: the next start reads exactly what was spent', async () => {
    const before = onDisk().spentUsd
    const f = fakeLlm()
    // The call comes back and is paid for; the browser check after it never returns.
    void tinker(f.llm, () => NOW_MS, checker(true))(tinkerJob, { dir, nowMs: NOW_MS })
    for (let i = 0; i < 50 && f.requests.length === 0; i++) await new Promise((r) => setTimeout(r, 5))
    await new Promise((r) => setTimeout(r, 20))
    expect(f.requests).toHaveLength(1)
    expect(f.truth()).toBeGreaterThan(0)

    // The process is gone, and what it knew in memory too. No result file was written.
    resetJournalWriters()
    expect(existsSync(join(dir, `mind/builds/${tinkerJob.id}.result.json`))).toBe(false)
    const lines = readBudgetJournal(dir).entries
    expect(lines).toHaveLength(1)
    expect(lines[0]!.call).toMatchObject({ kind: 'tinker', job: tinkerJob.id })
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth(), 10)
    expect(onDisk().journalProblem).toBeUndefined()

    // The next tick folds it into budget.json and prunes the journal: still exactly the truth, plus what the tick itself spent.
    const out = await runTick(dir, tickDeps())
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls), 10)
    expect(readBudgetJournal(dir).entries).toHaveLength(0)
  })

  it('a job that fails after its call has lost nothing, whatever its result says', async () => {
    const before = onDisk().spentUsd
    const f = fakeLlm()
    queue(tinkerJob)
    const broken: WorkChecker = { ...checker(), check: async () => Promise.reject(new Error('the browser fell over')) }
    await createBuildWorker({ dir, now: () => NOW_MS, handlers: { tinker: tinker(f.llm, () => NOW_MS, broken) } }).tick()
    const result = resultOf(tinkerJob.id)
    expect(f.requests.length).toBeGreaterThan(0)
    expect(result.status).toBe('failed')
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth(), 10)
    resetJournalWriters()
    const out = await runTick(dir, tickDeps())
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls), 10)
  })

  it('the result is written and settled: the journalled calls carry the job id and are counted once', async () => {
    const before = onDisk().spentUsd
    const f = fakeLlm()
    queue(tinkerJob)
    await createBuildWorker({ dir, now: () => NOW_MS, handlers: { tinker: tinker(f.llm) } }).tick()
    const result = resultOf(tinkerJob.id)
    expect(result.status).toBe('done')
    expect(result.calls).toHaveLength(1)
    expect(result.calls.every((c) => c.job === tinkerJob.id)).toBe(true)
    expect(result.calls.reduce((sum, c) => sum + c.usd, 0)).toBeCloseTo(f.truth(), 10)

    resetJournalWriters()
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth(), 10)
    const out = await runTick(dir, tickDeps())
    // Settled in this tick (its call is in the tick's list) and counted once.
    expect(out.calls.filter((c) => c.job === tinkerJob.id)).toHaveLength(1)
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls), 10)
    expect(readBudgetJournal(dir).entries).toHaveLength(0)
    // And a second tick does not take it again.
    const again = await runTick(dir, tickDeps(NOW_MS + 60_000))
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls) + ownUsd(again.calls), 10)
  })

  it('a call that comes back while git is rewriting the tree is not journalled: it goes back unmarked and is booked at the settle', async () => {
    const before = onDisk().spentUsd
    const f = fakeLlm()
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => (release = r))
    const slow: LlmClient = {
      ...f.llm,
      async complete<T>(req: LlmRequest<T>) {
        // The sync starts while the call is out, and ends after the job.
        void whileTreeBusy(() => held)
        return f.llm.complete(req)
      },
    }
    queue(tinkerJob)
    await createBuildWorker({ dir, now: () => NOW_MS, handlers: { tinker: tinker(slow) } }).tick()
    release()
    await held
    await new Promise((r) => setTimeout(r, 0))
    const result = resultOf(tinkerJob.id)
    expect(result.calls).toHaveLength(1)
    expect(result.calls[0]!.job).toBeUndefined()
    expect(existsSync(join(dir, BUDGET_JOURNAL)) ? readBudgetJournal(dir).entries : []).toHaveLength(0)
    const out = await runTick(dir, tickDeps())
    expect(onDisk().spentUsd).toBeCloseTo(before + f.truth() + ownUsd(out.calls.filter((c) => c.kind !== 'tinker')), 10)
  })
})

describe('a build job that is not a session, at night (v5)', () => {
  const night = () => bedMs + 30 * 60_000
  const handlers = (llm: LlmClient, now: () => number): Record<string, { job: JobRequest; run: BuildHandler }> => ({
    tinker: { job: tinkerJob, run: tinker(llm, now) },
    expand: { job: expandJob, run: createExpandHandler({ dir, llm, now }) },
    found: { job: foundJob, run: createFoundBuildHandler({ dir, llm, now }) },
  })

  for (const kind of ['tinker', 'expand', 'found'] as const) {
    it(`${kind}: a job that comes due while Merge is asleep waits and makes no call`, async () => {
      const f = fakeLlm()
      const h = handlers(f.llm, night)[kind]!
      expect(await h.run(h.job, { dir, nowMs: night() })).toEqual({ status: 'later', reason: 'asleep' })
      expect(f.requests).toHaveLength(0)
    })
    it(`${kind}: with forkling.json unreadable Merge is treated as asleep, by day too`, async () => {
      writeFileSync(join(dir, 'forkling.json'), '{ not json')
      const f = fakeLlm()
      const h = handlers(f.llm, () => NOW_MS)[kind]!
      expect(await h.run(h.job, { dir, nowMs: NOW_MS })).toEqual({ status: 'later', reason: 'asleep' })
      expect(f.requests).toHaveLength(0)
    })
    it(`${kind}: while the world is being synced the job waits`, async () => {
      const f = fakeLlm()
      const h = handlers(f.llm, () => NOW_MS)[kind]!
      const out = await whileTreeBusy(() => h.run(h.job, { dir, nowMs: NOW_MS }))
      expect(out).toEqual({ status: 'later', reason: 'the world is being synced' })
      expect(f.requests).toHaveLength(0)
    })
  }

  it('the worker writes no result for a job held at night, and runs it in the morning', async () => {
    const f = fakeLlm()
    let now = night()
    queue({ ...tinkerJob, requestedAt: new Date(now).toISOString() })
    const worker = createBuildWorker({ dir, now: () => now, handlers: { tinker: tinker(f.llm, () => now) } })
    for (let i = 0; i < 5; i++, now += 30 * 60_000) expect(await worker.tick()).toMatchObject({ ran: null })
    expect(f.requests).toHaveLength(0)
    expect(existsSync(join(dir, `mind/builds/${tinkerJob.id}.result.json`))).toBe(false)
    const f2 = Forkling.parse(JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')))
    now = sleepWindow('2026-12-10', f2.seed, f2.timezone).wakeMs + 3 * 3_600_000
    expect(await worker.tick()).toMatchObject({ ran: tinkerJob.id })
    expect(f.requests).toHaveLength(1)
  })

  it('a job that runs into bedtime makes no further call', async () => {
    // The first work fails its check, so a second call is due; by then it is night.
    let now = NOW_MS
    const f = fakeLlm()
    const failing: WorkChecker = {
      ...checker(),
      check: async () => {
        now = night()
        return { ok: false, reasons: ['nothing was drawn'], thumb: null }
      },
    }
    const out = await tinker(f.llm, () => now, failing)(tinkerJob, { dir, nowMs: NOW_MS })
    expect(f.requests).toHaveLength(1)
    expect(out.status).not.toBe('later')
    // What the one call cost is in the result and on disk.
    expect((out.extra?.calls ?? []).map((c) => c.job)).toEqual([tinkerJob.id])
    expect(readBudgetJournal(dir).entries).toHaveLength(1)
  })
})

describe('with v5 off a build job that is not a session is as it was', () => {
  it('runs at night, journals nothing, and its calls go back unmarked for the settle', async () => {
    v5Off()
    const night = bedMs + 30 * 60_000
    const f = fakeLlm()
    const out = await tinker(f.llm, () => night)(tinkerJob, { dir, nowMs: night })
    expect(out.status).toBe('done')
    expect(f.requests).toHaveLength(1)
    const calls = (out.extra?.calls ?? []) as BudgetCall[]
    expect(calls).toHaveLength(1)
    expect(calls.every((c) => c.job === undefined)).toBe(true)
    expect(Object.keys(calls[0]!).sort()).toEqual(['at', 'cacheRead', 'cacheWrite', 'input', 'kind', 'model', 'output', 'usd'])
    expect(existsSync(join(dir, BUDGET_JOURNAL))).toBe(false)
  })
  it('runs while the world is being synced, as before', async () => {
    v5Off()
    const f = fakeLlm()
    const out = await whileTreeBusy(() => tinker(f.llm)(tinkerJob, { dir, nowMs: NOW_MS }))
    expect(out.status).toBe('done')
    expect(existsSync(join(dir, BUDGET_JOURNAL))).toBe(false)
  })
  it('an expand job at night makes its call, and a found job reaches its own checks, not a wait', async () => {
    v5Off()
    const night = bedMs + 30 * 60_000
    let asked = 0
    const refusing: LlmClient = { ...quiet, complete: async (req) => (asked++, quiet.complete(req)) }
    const expand = await createExpandHandler({ dir, llm: refusing, now: () => night })(expandJob, { dir, nowMs: night })
    expect(expand).toMatchObject({ status: 'failed', reason: 'the model refused' })
    expect(asked).toBe(1)
    expect((expand.extra?.calls ?? []).every((c) => c.job === undefined)).toBe(true)
    const found = await createFoundBuildHandler({ dir, llm: refusing, now: () => night })(foundJob, { dir, nowMs: night })
    expect(found).toMatchObject({ status: 'failed', reason: 'the request lantern-hall is not here any more' })
    expect(existsSync(join(dir, BUDGET_JOURNAL))).toBe(false)
  })
})

describe("the fast-forward's night rail covers the build worker's calls (v5)", () => {
  it('reports a call a build job made while Merge was in bed, and none by day', async () => {
    let now = NOW_MS
    const broke: string[] = []
    const f = fakeLlm()
    const watch = nightWatched(() => now >= bedMs, (kind) => broke.push(kind))
    const llm = watch.client(f.llm)
    await llm.complete({ kind: 'expand', model: 'claude-sonnet-5-5', system: 's', user: 'u', maxTokens: 10 } as LlmRequest)
    expect(broke).toEqual([])
    now = bedMs + 60_000
    await llm.complete({ kind: 'expand', model: 'claude-sonnet-5-5', system: 's', user: 'u', maxTokens: 10 } as LlmRequest)
    const session = watch.session({ turn: async () => ({ content: [], stopReason: 'end_turn', usage: USAGE }) })
    await session.turn({ model: 'claude-haiku-5-5' } as Parameters<typeof session.turn>[0])
    expect(broke).toEqual(['expand', 'session'])
    expect(f.requests).toHaveLength(2)
  })
})
