import { createHash } from 'node:crypto'
import type { Adapter, Adapters } from './acts/adapter.ts'
import { fakeAdapter } from './acts/fake-adapter.ts'
import { outboxHash } from './acts/hash.ts'
import { recoverActs } from './acts/queue.ts'
import type { ActQueueSeam } from './acts/step.ts'
import type { SeenCrash, SeenSend } from './fast-forward-judges.ts'

/**
 * Acts in a fast-forward run (spec v5 10, decided 14): the fake adapter (decided 5.9) and what the server's loop gives the act queue,
 * over the run's fake clock. Only a fast-forward run and tests use it, never a server: the adapter sends nothing anywhere, the "commit"
 * is a note in memory (the world has no remote), and the owner is the simulated Roman.
 *
 * Every send is noted with the outbox's hash at that moment, for the acts rule. One crash can be planned, on the first act that gets
 * that far:
 * - `before-send`: the queue's own hook (`afterSendingCommitted`) throws after `sending` was committed and before the adapter is called,
 *   as a server that died there. The run then does what the server's start does (`recoverActs`): the act becomes `unknown`.
 * - `after-send`: the adapter sends, and then its answer is lost. The queue cannot know more than that it may have gone out.
 * Either way the act must never be sent again.
 */
export type ActCrash = SeenCrash['kind']
export const ACT_CRASHES: readonly ActCrash[] = ['before-send', 'after-send']

export interface FastForwardActs {
  /** `TickDeps.adapters`: the fake adapter alone. */
  adapters: Adapters
  /** `TickDeps.actQueue`. */
  seam: ActQueueSeam
  /** Every send through the fake adapter, in order. */
  sends: SeenSend[]
  /** Every "commit" the queue asked for. */
  commits: { at: string; message: string }[]
  /** The planned crashes that happened. */
  crashes: SeenCrash[]
  /** After each tick: the server's start after a crash that stopped it (every act found `sending` becomes `unknown`). */
  afterTick: () => void
}

export function fastForwardActs(o: { dir: string; clock: () => number; owner: string; crash?: ActCrash | null }): FastForwardActs {
  const iso = () => new Date(o.clock()).toISOString()
  const inner = fakeAdapter({ at: iso })
  const sends: SeenSend[] = []
  const commits: FastForwardActs['commits'] = []
  const crashes: SeenCrash[] = []
  let restart = false
  const planned = (kind: ActCrash) => o.crash === kind && crashes.length === 0

  const adapter: Adapter = {
    ...inner,
    async send(act, files, key) {
      sends.push({ act: act.id, sha256: outboxHash(o.dir, act) ?? 'unreadable', at: iso() })
      const results = await inner.send(act, files, key)
      if (planned('after-send')) {
        crashes.push({ act: act.id, at: iso(), kind: 'after-send' })
        throw new Error('fast-forward: the planned loss of the answer after the send')
      }
      return results
    },
  }

  const seam: ActQueueSeam = {
    async commit(message) {
      commits.push({ at: iso(), message })
      return { sha: createHash('sha1').update(`${commits.length}:${message}`).digest('hex') }
    },
    repoUrl: `http://localhost/fast-forward/${o.owner}/world`,
    owner: o.owner,
    async afterSendingCommitted(act) {
      if (!planned('before-send')) return
      crashes.push({ act: act.id, at: iso(), kind: 'before-send' })
      restart = true
      throw new Error('fast-forward: the planned crash between sending and recording')
    },
  }

  return {
    adapters: { fake: adapter },
    seam,
    sends,
    commits,
    crashes,
    afterTick() {
      if (!restart) return
      restart = false
      recoverActs(o.dir)
    },
  }
}
