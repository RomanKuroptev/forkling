import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canSpend, estimateCallUsd, modelFor } from '../budget.ts'
import { POLL_MS } from '../proposals/queue.ts'
import { pollDue } from '../proposals/quest-mind.ts'
import { commitAndPush, type GitRunner } from '../tick/git.ts'
import type { Tick } from '../tick/context.ts'
import { writeV5Now } from '../tick/v5-seams.ts'
import { runActQueue, type ActQueueDeps, type ActReader } from './queue.ts'

/**
 * What only the server's loop gives a tick so the act queue can run (C.md, "the queue"): the commit that pushes the world at once
 * (`sending` is pushed before any send, decided 5.4), the world repo's address and its owner's login. The Actions tick and the
 * fast-forward never set it, so the queue never runs there.
 */
export interface ActQueueSeam {
  commit: ActQueueDeps['commit']
  repoUrl: string
  owner: string
}

/**
 * The server's commit for the queue: stage and commit what is on disk, push (tried again even when nothing new is staged, so an
 * earlier failed push goes out too), and return the pushed head. It throws when the push fails, so `sending` is never followed by a
 * send that was not pushed first.
 */
export function actQueueCommit(git: GitRunner): ActQueueDeps['commit'] {
  return async (message) => {
    const pushed = await commitAndPush(git, message, { retryPush: true })
    if (pushed !== 'pushed') throw new Error(`the act commit was not pushed (${pushed})`)
    // "Pushed" is not enough: a `git add` that failed (an index.lock held by a build session's commit) commits nothing and still
    // pushes. The act files and the powers must be clean, and the head must be the remote's.
    const dirty = await git(['status', '--porcelain', '--', 'acts/', 'mind/powers.json'])
    if (dirty.code !== 0 || dirty.stdout.trim() !== '') throw new Error('the act commit left act files uncommitted')
    const head = await git(['rev-parse', 'HEAD'])
    const upstream = await git(['rev-parse', '@{u}'])
    const sha = head.stdout.trim()
    if (head.code !== 0 || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('the act commit has no head')
    if (upstream.code !== 0 || upstream.stdout.trim() !== sha) throw new Error('the act commit is not the remote head')
    return { sha }
  }
}

/** A generous estimate of one actcheck call (the act, its trial and up to 40,000 characters of files): for the guard only. */
const ACTCHECK_ESTIMATE = { input: 30_000, output: 1_500 }

/**
 * Whatever reader the step is given, it makes no call (returns null, so the act waits at `drafted`) while Merge sleeps (decided 8.9)
 * or while the budget guard says no for Sonnet (a check never falls back to a weaker model).
 */
export function guardedReader(t: Pick<Tick, 'asleep' | 'budget' | 'credits'>, inner: ActReader): ActReader {
  return async (input) => {
    if (t.asleep) return null
    const model = modelFor('actcheck', t.budget, t.credits)
    if (!canSpend(t.budget, estimateCallUsd(model, ACTCHECK_ESTIMATE.input, ACTCHECK_ESTIMATE.output), t.credits)) return null
    return inner(input)
  }
}

/**
 * The proposal files this tick changed in memory are written before the queue reads them: a `dropped`, a review ended by the clock or
 * a closed issue read in this tick's intake is only queued in `t.v5Writes` until the tick's end, and the queue reads the disk. Returns
 * false when one of them is not on disk afterwards (it failed, or the file did not read this tick and is never overwritten): then the
 * queue does not run this tick. The end-of-tick `writeV5` writes the same text again, which changes nothing.
 */
export function flushProposalWrites(t: Tick): boolean {
  const last = new Map(t.v5Writes.filter((w) => w.path.startsWith('proposals/')).map((w) => [w.path, w.text]))
  try {
    for (const [path, text] of last) writeV5Now(t, { path, text })
  } catch (e) {
    t.notes.push(`acts: a proposal file could not be written before the queue (${e instanceof Error ? e.message.slice(0, 80) : 'unknown'}), so it waits`)
    return false
  }
  for (const [path, text] of last) {
    const full = join(t.dir, path)
    if (!existsSync(full) || readFileSync(full, 'utf8').replace(/\r\n/g, '\n') !== text) {
      t.notes.push(`acts: ${path} is not on disk as this tick left it, so the queue waits`)
      return false
    }
  }
  return true
}

/**
 * The second reader of an act (decided 9.3, `actcheck`). Lane B builds the call (C.md, "the actcheck prompt"); until it is on main no
 * call is made and every act waits at `drafted`, which is what `null` means. When it lands it is made with `t.ask`, which books
 * every paid call with `recordJournaled`, and it must return null while Merge sleeps.
 */
function actReader(_t: Tick): ActReader {
  return async () => null
}

/**
 * The act queue in the server's loop (C.md: last in V5_WORK, so an act drafted this tick is read in the same poll). Runs only while
 * v5 is on (`runV5`), only where the loop gave `actQueue` and an issue client, and at most once in 5 minutes (the poll clock, kept
 * in `mind/state.json` like the issue queue's), awake or asleep. Everything it changes is on disk at once (act files, powers) and
 * goes out with the loop's next commit; `sending` is pushed by the queue itself before a send. A failure is a note, never a crash:
 * the next poll tries again, and an act left `sending` by a failed push is made `unknown` there and never sent.
 */
export async function actQueueStep(t: Tick): Promise<void> {
  const seam = t.deps.actQueue
  if (!seam || !t.deps.issues || t.deps.dryRun) return
  if (!pollDue(t, 'acts', POLL_MS)) return
  if (!flushProposalWrites(t)) return
  try {
    const r = await runActQueue({
      dir: t.dir,
      issues: t.deps.issues,
      adapters: t.deps.adapters ?? {},
      reader: guardedReader(t, actReader(t)),
      nowIso: t.nowIso,
      commit: seam.commit,
      repoUrl: seam.repoUrl,
      owner: seam.owner,
    })
    for (const p of r.problems) t.notes.push(`acts: ${p}`)
    if (r.busy) t.notes.push(`acts: another run holds the queue (pid ${r.busy.pid}${r.busy.ageSeconds === null ? '' : `, ${r.busy.ageSeconds} s`})`)
    if (r.changed.length > 0) t.notes.push(`acts: ${r.changed.length} changed (${r.changed.slice(0, 5).join(', ')})`)
  } catch (e) {
    t.notes.push(`acts: the queue stopped (${e instanceof Error ? e.message.slice(0, 120) : 'unknown'}); an act left sending is never sent, and the next poll goes on`)
  }
}
