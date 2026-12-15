import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Forkling } from '@forkling/schema'
import { isAsleepAt } from '@forkling/sim'
import { readMindConfig } from '../tick/variety.ts'
import { treeBusy } from '../tree-busy.ts'

/**
 * When a build job waits under v5: one rule for every kind the build worker runs (a session, an expand, the fallback found, a full
 * tinker). With v5 off none of this is read and a job starts as it always did.
 */

/** Whether Merge is in bed at `ms`, from the world's own `forkling.json`. True when that cannot be read. */
export function asleepAt(world: string, ms: number): boolean {
  // Fails closed: when forkling.json cannot be read, Merge is treated as asleep and no call is made.
  try {
    const f = Forkling.parse(JSON.parse(readFileSync(join(world, 'forkling.json'), 'utf8')))
    return isAsleepAt(ms, { seed: f.seed, timezone: f.timezone, ...(f.lateNight ? { lateNight: f.lateNight } : {}) })
  } catch {
    return true
  }
}

/**
 * Why a build job does not start now, or null when it may. Under v5 no job starts while Merge is in bed (decided 8.9): it waits for
 * the morning. And none starts while git may be rewriting the world's tree (tree-busy.ts): its guard would read a budget.json that is
 * older, or about to be reset; the job waits for the worker's next run. With v5 off, always null.
 */
export function holdUnderV5(world: string, ms: number): string | null {
  if (!readMindConfig(world).config.v5.on) return null
  if (asleepAt(world, ms)) return 'asleep'
  if (treeBusy()) return 'the world is being synced'
  return null
}
