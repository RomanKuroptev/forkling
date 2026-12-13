import { POLL_MS } from '../proposals/queue.ts'
import { pollDue } from '../proposals/quest-mind.ts'
import { commitAndPush, type GitRunner } from '../tick/git.ts'
import type { Tick } from '../tick/context.ts'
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
    const head = await git(['rev-parse', 'HEAD'])
    if (head.code !== 0 || !/^[0-9a-f]{40}$/.test(head.stdout.trim())) throw new Error('the act commit has no head')
    return { sha: head.stdout.trim() }
  }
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
  try {
    const r = await runActQueue({
      dir: t.dir,
      issues: t.deps.issues,
      adapters: t.deps.adapters ?? {},
      reader: actReader(t),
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
