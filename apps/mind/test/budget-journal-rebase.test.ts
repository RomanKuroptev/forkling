import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BudgetLedger, SessionJob, type BudgetCall } from '@forkling/schema'
import { foldBudgetJournal, journalSessionCall, readBudgetJournal, resetJournalWriters } from '../src/budget.ts'
import { createProject } from '../src/builds/projects.ts'
import type { Sandbox, SandboxRun } from '../src/builds/sandbox-run.ts'
import { emptyPageResult } from '../src/builds/sandbox-runner.ts'
import { createSessionHandler } from '../src/builds/session-job.ts'
import type { SessionBlock, SessionModel } from '../src/builds/session.ts'
import { commitAndPush, gitRunner, type GitRunner } from '../src/tick/git.ts'
import { treeBusy, whileTreeBusy } from '../src/tree-busy.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * The review of #585: the loop's `commitAndPush` runs `git pull --rebase` while the build worker keeps going. A rebase checks out the
 * remote's tree, so for a moment brain/budget.json on disk is an older one, and a `rebase --abort` resets the tracked files. A session
 * call journalled in that window would be numbered at or below what is really counted, or wiped, and its `job` mark makes the settle
 * skip it: lost. So nothing is journalled while git may rewrite the tree (the call is booked at the settle, as before), and a session
 * numbers after the highest number this process has seen.
 */

const TZ = 'Europe/Stockholm'
const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const ledger = (spent: number, n: number) => JSON.stringify({ ...BudgetLedger.parse({ month: '2026-12', capUsd: 15, spentUsd: spent }), journalN: n })
const call: BudgetCall = { at: '2026-12-10T10:00:00Z', kind: 'session', model: 'claude-haiku-5-5', input: 1, cacheRead: 0, cacheWrite: 0, output: 1, usd: 0.5, job: 'session-1' }

let root: string
let world: string
let other: string
beforeEach(() => {
  resetJournalWriters()
  root = mkdtempSync(join(tmpdir(), 'journal-rebase-'))
  const remote = join(root, 'remote.git')
  world = join(root, 'world')
  other = join(root, 'other')
  g(root, 'init', '-q', '--bare', '-b', 'main', remote)
  for (const d of [world, other]) {
    if (d === other) g(root, 'clone', '-q', remote, d)
    else g(root, 'clone', '-q', remote, d)
    g(d, 'config', 'user.email', 'a@b.c')
    g(d, 'config', 'user.name', 'a')
    g(d, 'config', 'core.autocrlf', 'false')
    if (d === world) g(d, 'checkout', '-q', '-b', 'main')
  }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** The first commit of the world, pushed; `other` then fetches it. */
function firstCommit(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(world, path, '..'), { recursive: true })
    writeFileSync(join(world, path), text)
  }
  g(world, 'add', '-A')
  g(world, 'commit', '-q', '-m', 'one')
  g(world, 'push', '-q', '-u', 'origin', 'main')
  g(other, 'pull', '-q', 'origin', 'main')
}
/** A commit pushed from elsewhere (a work PR merged on GitHub): the remote is ahead. */
function remoteCommit(path: string, text: string) {
  mkdirSync(join(other, path, '..'), { recursive: true })
  writeFileSync(join(other, path), text)
  g(other, 'add', '-A')
  g(other, 'commit', '-q', '-m', 'work')
  g(other, 'push', '-q', 'origin', 'main')
}
/** What budget.json and the journal on disk count, plus the call if it was not journalled (the settle books an unmarked call). */
function counted(journalled: boolean): number {
  const after = BudgetLedger.parse(JSON.parse(readFileSync(join(world, 'brain/budget.json'), 'utf8')))
  return foldBudgetJournal(world, after, TZ).spentUsd + (journalled ? 0 : call.usd)
}

describe('a session call booked while the loop commits and pushes (v5)', () => {
  it('during the checkout of a pull with rebase: not journalled, booked at the settle; nothing lost (real git, the post-checkout hook)', async () => {
    firstCommit({ 'brain/budget.json': ledger(1, 3) })
    remoteCommit('works/x.txt', 'x')
    // The tick wrote budget.json (journalN 9, $2) and pruned the journal; the loop now commits and pushes.
    writeFileSync(join(world, 'brain/budget.json'), ledger(2, 9))
    const marker = join(root, 'in-rebase').replace(/\\/g, '/')
    const hook = join(world, '.git/hooks/post-checkout')
    writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\nsleep 3\n`)
    chmodSync(hook, 0o755)
    const pushing = commitAndPush(gitRunner(world), 'tick')
    for (let i = 0; i < 200 && !existsSync(marker); i++) await new Promise((r) => setTimeout(r, 25))
    expect(existsSync(marker)).toBe(true)
    // The older budget.json is on disk now.
    expect((JSON.parse(readFileSync(join(world, 'brain/budget.json'), 'utf8')) as { journalN: number }).journalN).toBe(3)
    expect(treeBusy()).toBe(true)
    const journalled = journalSessionCall(world, call)
    expect(await pushing).toBe('pushed')
    expect(treeBusy()).toBe(false)
    expect(journalled).toBe(false)
    expect(counted(journalled)).toBeCloseTo(2.5, 10)
  }, 30_000)

  it('during a rebase --abort with the journal tracked at HEAD: not journalled, so the reset cannot wipe it; nothing lost', async () => {
    // The journal was committed with a line budget.json does not count yet (a crash after the append, before the write).
    firstCommit({ 'brain/budget.json': ledger(1, 3), 'brain/budget-journal.jsonl': JSON.stringify({ n: 4, call: { ...call, job: undefined, usd: 0.25 } }) + '\n', 'places/a.txt': 'a' })
    remoteCommit('places/a.txt', 'theirs')
    writeFileSync(join(world, 'places/a.txt'), 'ours')
    const real = gitRunner(world)
    let journalled: boolean | null = null
    // The pull conflicts, so the rebase is aborted; the session's call is booked just before the abort runs.
    const git: GitRunner = async (args) => {
      if (args[0] === 'rebase' && args[1] === '--abort' && journalled === null) journalled = journalSessionCall(world, call)
      return real(args)
    }
    expect(await commitAndPush(git, 'tick')).toBe('push-failed')
    expect(journalled).toBe(false)
    // The committed line is still there and still counted; the call is booked at the settle.
    expect(readBudgetJournal(world, 3).entries.map((e) => e.n)).toEqual([4])
    expect(counted(journalled!)).toBeCloseTo(1.75, 10)
  }, 30_000)

  it('a session numbers after the highest number this process has seen, even when budget.json on disk is older', () => {
    mkdirSync(join(world, 'brain'), { recursive: true })
    writeFileSync(join(world, 'brain/budget.json'), ledger(2, 9))
    foldBudgetJournal(world, BudgetLedger.parse(JSON.parse(readFileSync(join(world, 'brain/budget.json'), 'utf8'))), TZ)
    // An older budget.json appears on disk (any way at all): the next line is still 10, never 4.
    writeFileSync(join(world, 'brain/budget.json'), ledger(1, 3))
    expect(journalSessionCall(world, call)).toBe(true)
    writeFileSync(join(world, 'brain/budget.json'), ledger(2, 9))
    expect(readBudgetJournal(world, 9).entries.map((e) => e.n)).toEqual([10])
    expect(counted(true)).toBeCloseTo(2.5, 10)
  })

  it('the high-water key is the resolved folder: a path written another way is the same world', () => {
    mkdirSync(join(world, 'brain'), { recursive: true })
    writeFileSync(join(world, 'brain/budget.json'), ledger(2, 9))
    foldBudgetJournal(`${world}/brain/..`, BudgetLedger.parse(JSON.parse(readFileSync(join(world, 'brain/budget.json'), 'utf8'))), TZ)
    writeFileSync(join(world, 'brain/budget.json'), ledger(1, 3))
    expect(journalSessionCall(world, call)).toBe(true)
    expect(readBudgetJournal(world, 9).entries.map((e) => e.n)).toEqual([10])
  })
})

describe("a build session's guard while git may rewrite the tree (v5)", () => {
  const NOW = '2026-12-10T13:00:00.000Z'
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])
  const sandbox: Sandbox = {
    sandboxed: true,
    run: async (): Promise<SandboxRun> => ({ ...emptyPageResult({ loaded: true, rendered: true }), screenshotPng: PNG, sandboxed: true }),
    available: async () => true,
    close: async () => undefined,
  }
  const use = (name: string, input: unknown = {}): SessionBlock => ({ type: 'tool_use', id: `t-${Math.random().toString(36).slice(2, 8)}`, name, input })
  const job = SessionJob.parse({ id: 'session-20261210130000', kind: 'session', requestedAt: NOW, target: 'Tide clock', reason: 'r', pointsInHand: 900 })
  const run = (model: SessionModel) => createSessionHandler({ model, sandbox, requireSandbox: true, git: null, now: () => Date.parse(NOW), timezone: TZ })(job, { dir: world, nowMs: Date.parse(NOW) })
  const setup = () => {
    rmSync(world, { recursive: true, force: true })
    cpSync(sampleWorldDir('day-1'), world, { recursive: true })
    const made = createProject(world, { name: 'Tide clock', aim: 'a pool clock', now: new Date(NOW) })
    if (!made.ok) throw new Error(made.reason)
    writeFileSync(join(world, 'brain/budget.json'), ledger(0, 0))
  }

  it('does not start while git is busy: the job waits', async () => {
    setup()
    let release = () => undefined as void
    const busy = whileTreeBusy(() => new Promise<void>((r) => (release = r)))
    const turns: number[] = []
    const out = await run({ turn: async () => (turns.push(1), { content: [use('finish', { caption: 'c', outcome: 'continue' })], stopReason: 'tool_use', usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 } }) })
    release()
    await busy
    expect(out).toMatchObject({ status: 'later' })
    expect(turns).toHaveLength(0)
  })

  it('reads no budget file from disk while git is busy (a budget.json at the cap appearing then does not stop it), and reads again after', async () => {
    setup()
    let release = () => undefined as void
    let busy: Promise<void> | null = null
    let turns = 0
    const model: SessionModel = {
      async turn() {
        turns++
        if (turns === 1) {
          // Git starts rewriting the tree, and a budget.json at the cap is on disk for the moment.
          busy = whileTreeBusy(() => new Promise<void>((r) => (release = r)))
          writeFileSync(join(world, 'brain/budget.json'), ledger(15, 0))
        }
        if (turns === 3) {
          release()
          await busy
        }
        return { content: [use('list_files')], stopReason: 'tool_use', usage: { input: 1000, cacheRead: 0, cacheWrite: 0, output: 300 } }
      },
    }
    await run(model)
    // Turns 2 and 3 ran on the ledger read before git began; after git let go the file was read again, and the cap stopped turn 4.
    expect(turns).toBe(3)
  })
})
