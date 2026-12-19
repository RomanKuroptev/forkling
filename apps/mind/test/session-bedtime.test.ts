import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Forkling, SessionJob } from '@forkling/schema'
import { sleepWindow } from '@forkling/sim'
import { createBuildWorker } from '../src/build-worker.ts'
import { readProject } from '../src/builds/projects.ts'
import type { Sandbox, SandboxRun } from '../src/builds/sandbox-run.ts'
import { emptyPageResult } from '../src/builds/sandbox-runner.ts'
import { createSessionHandler } from '../src/builds/session-job.ts'
import type { SessionBlock, SessionModel, SessionTurnRequest } from '../src/builds/session.ts'

/** Lane F (decided 8.9): under v5 no session starts at night and a running one stops at bedtime. With v5 off nothing changes. */

const templates = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])
const PAGE = '<!doctype html><html><head><title>t</title></head><body><canvas></canvas></body></html>'
const sandbox: Sandbox = {
  sandboxed: true,
  run: async (): Promise<SandboxRun> => ({ ...emptyPageResult({ loaded: true, rendered: true }), screenshotPng: PNG, sandboxed: true }),
  available: async () => true,
  close: async () => undefined,
}
const use = (name: string, input: unknown = {}): SessionBlock => ({ type: 'tool_use', id: `t-${Math.random().toString(36).slice(2, 8)}`, name, input })

let world: string
let bedMs: number
let wakeMs: number
beforeEach(() => {
  world = mkdtempSync(join(tmpdir(), 'bedtime-'))
  copyFileSync(join(templates, 'forkling.json'), join(world, 'forkling.json'))
  const f = Forkling.parse(JSON.parse(readFileSync(join(world, 'forkling.json'), 'utf8')))
  const w = sleepWindow('2026-12-08', f.seed, f.timezone)
  bedMs = w.bedMs
  wakeMs = w.wakeMs
})
afterEach(() => rmSync(world, { recursive: true, force: true }))

const v5 = (on: boolean) => {
  mkdirSync(join(world, 'mind'), { recursive: true })
  writeFileSync(join(world, 'mind/config.json'), JSON.stringify(on ? { v5: { on: true } } : {}))
}
const jobAt = (ms: number) => SessionJob.parse({ id: 'session-20261208100000', kind: 'session', requestedAt: new Date(ms).toISOString(), target: 'Tide clock', reason: 'I want the pool to fill.', pointsInHand: 900 })
const recorder = (turns: SessionBlock[][], onTurn: () => void = () => undefined) => {
  const requests: SessionTurnRequest[] = []
  const model: SessionModel = {
    async turn(r) {
      // Under v5 every project has an Opus plan before its first session (19 December 2026): answered here, not a session turn.
      if (r.kind) return { content: [{ type: 'text', text: 'THE PLAN' }], stopReason: 'end_turn', usage: { input: 1000, cacheRead: 0, cacheWrite: 0, output: 300 } }
      requests.push(r)
      onTurn()
      return { content: turns[Math.min(requests.length - 1, turns.length - 1)]!, stopReason: 'tool_use', usage: { input: 1000, cacheRead: 0, cacheWrite: 0, output: 300 } }
    },
  }
  return { model, requests }
}
const handler = (model: SessionModel, now: () => number) => createSessionHandler({ model, sandbox, requireSandbox: true, git: null, now, timezone: 'Europe/Stockholm' })

describe('a session at night', () => {
  const night = () => bedMs + 30 * 60_000
  it('with v5 on, a job picked up while Merge is asleep waits and makes no call', async () => {
    v5(true)
    const { model, requests } = recorder(finish)
    const out = await handler(model, night)(jobAt(night()), { dir: world, nowMs: night() })
    expect(out).toMatchObject({ status: 'later', reason: 'asleep' })
    expect(requests).toHaveLength(0)
  })
  it('the same job at 10:00 with v5 on runs', async () => {
    v5(true)
    const at = wakeMs + 3 * 3_600_000
    const { model, requests } = recorder(finish)
    expect((await handler(model, () => at)(jobAt(at), { dir: world, nowMs: at })).status).toBe('done')
    expect(requests.length).toBeGreaterThan(0)
  })
  it('with v5 on and forkling.json missing or corrupt, Merge is treated as asleep: the job waits and nothing is called', async () => {
    v5(true)
    for (const damage of ['missing', 'corrupt'] as const) {
      if (damage === 'missing') rmSync(join(world, 'forkling.json'))
      else writeFileSync(join(world, 'forkling.json'), '{ not json')
      const at = wakeMs + 3 * 3_600_000
      const { model, requests } = recorder(finish)
      expect(await handler(model, () => at)(jobAt(at), { dir: world, nowMs: at })).toMatchObject({ status: 'later', reason: 'asleep' })
      expect(requests).toHaveLength(0)
    }
  })
  it('with v5 off the night changes nothing: the session runs as it does today', async () => {
    v5(false)
    const { model, requests } = recorder(finish)
    const out = await handler(model, night)(jobAt(night()), { dir: world, nowMs: night() })
    expect(out.status).toBe('done')
    expect(requests.length).toBeGreaterThan(0)
  })
})

const FLIP = 4
const finish = [[use('write_file', { path: 'index.html', content: PAGE })], [use('finish', { caption: 'a pool', outcome: 'continue' })]]

describe('a running session at bedtime', () => {
  const run = async (on: boolean) => {
    v5(on)
    let now = bedMs - 5 * 60_000
    const { model, requests } = recorder([[use('write_file', { path: 'index.html', content: PAGE })], [use('write_file', { path: 'extra.js', content: 'x' })], [use('finish', { caption: 'late', outcome: 'continue' })]], () => {
      now = bedMs + 60_000
    })
    const out = await handler(model, () => now)(jobAt(bedMs - 5 * 60_000), { dir: world, nowMs: bedMs - 5 * 60_000 })
    return { out, requests }
  }
  it('with v5 on stops before its next model turn, keeps what it wrote and says why', async () => {
    const { out, requests } = await run(true)
    expect(requests).toHaveLength(1)
    expect(out.status).toBe('done')
    expect(existsSync(join(world, 'projects/tide-clock/src/index.html'))).toBe(true)
    const project = readProject(world, 'tide-clock')!
    expect(project.sessions.at(-1)!.caption).toContain('bedtime')
    expect(project.status).toBe('building')
    // The turn in flight is booked, and the session is recorded as one the engine ended.
    expect((out.extra!.calls as { kind: string }[]).filter((c) => c.kind === 'session')).toHaveLength(1)
    expect(project.sessions.at(-1)!.engine).toBe(true)
  })
  it('bedtime before the first turn leaves no empty session: the job waits (later) and the project is untouched', async () => {
    v5(true)
    const awake = bedMs - 5 * 60_000
    let calls = 0
    const now = () => (++calls <= FLIP ? awake : bedMs + 60_000)
    const { model, requests } = recorder(finish)
    const out = await handler(model, now)(jobAt(awake), { dir: world, nowMs: awake })
    expect(out).toMatchObject({ status: 'later', reason: 'asleep' })
    expect(requests).toHaveLength(0)
    expect(existsSync(join(world, 'projects/tide-clock'))).toBe(false)
  })
  it('with v5 off it goes on past bedtime, as today', async () => {
    const { requests } = await run(false)
    expect(requests.length).toBeGreaterThan(1)
  })
})

describe('the points at pickup (v5)', () => {
  const state = (points: number) => {
    mkdirSync(join(world, 'mind'), { recursive: true })
    writeFileSync(join(world, 'mind/state.json'), JSON.stringify({ allowance: { points, day: '2026-12-08' } }))
  }
  it('a job written with 900 points runs on what the allowance holds now', async () => {
    const at = wakeMs + 3 * 3_600_000
    v5(true)
    state(50)
    const low = recorder(finish)
    const out = await handler(low.model, () => at)(jobAt(at), { dir: world, nowMs: at })
    expect(out.status).toBe('failed')
    expect(low.requests).toHaveLength(0)
    rmSync(join(world, 'projects'), { recursive: true, force: true })
    v5(false)
    const off = recorder(finish)
    expect((await handler(off.model, () => at)(jobAt(at), { dir: world, nowMs: at })).status).toBe('done')
  })
})

describe('a job that waits for the morning, through the build worker', () => {
  it('stays pending at night and runs once Merge is awake', async () => {
    v5(true)
    let now = bedMs + 30 * 60_000
    const requestedAt = new Date(now).toISOString()
    mkdirSync(join(world, 'mind/builds'), { recursive: true })
    writeFileSync(join(world, 'mind/builds/session-20261208100000.json'), JSON.stringify(jobAt(now)))
    const { model, requests } = recorder(finish)
    const worker = createBuildWorker({ dir: world, now: () => now, handlers: { session: handler(model, () => now) } })
    expect((await worker.tick()).ran).toBeNull()
    expect(existsSync(join(world, 'mind/builds/session-20261208100000.result.json'))).toBe(false)
    expect(requests).toHaveLength(0)
    now = wakeMs + 24 * 3_600_000 + 3 * 3_600_000
    expect(requestedAt).toBeTruthy()
    expect((await worker.tick()).ran).toBe('session-20261208100000')
    expect(existsSync(join(world, 'mind/builds/session-20261208100000.result.json'))).toBe(true)
    expect(requests.length).toBeGreaterThan(0)
  })
})
