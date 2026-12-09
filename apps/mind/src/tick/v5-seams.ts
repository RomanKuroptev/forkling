import type { SearchResult } from '@forkling/schema'
import type { Usage } from '../budget.ts'
import { writeText } from '../world.ts'
import { proposalClockStep } from '../proposals/steps.ts'
import { proposeStep } from '../proposals/propose.ts'
import { checkStep } from '../proposals/check.ts'
import { queueStep } from '../proposals/queue.ts'
import { trialReviewStep } from '../proposals/trials.ts'
import { hintReplyStep, hintsBlock, hintsStep } from '../proposals/hints.ts'
import type { SystemBlock, UserBlock } from '../prompts.ts'
import type { Tick, TickDeps } from './context.ts'

/**
 * The one place where the v5 lanes register their work (decided 12: lane B owns the wiring). Every list here runs only while
 * `mind/config.json` has `v5.on` true; with it off nothing in this file is called, and Merge acts exactly as v0.19.4 (decided 1.1).
 *
 * Another lane hands its line to the coordinator as `{module, function, list, position}`, and lane B adds it here.
 */

/** A step of the tick. It reads and writes the shared `Tick`, like every step in `tick/`. */
export type V5Step = (t: Tick) => void | Promise<void>

/**
 * Code-only steps that take in what arrived since the last tick, before the plan is looked at (`route`): Roman's labels and comments,
 * check results, hints, ledger comments, act states. No model call here.
 */
export const V5_INTAKE: V5Step[] = [
  // Lane B: the issue queue, every 5 minutes: Roman's labels and comments, then checked proposals sent (decided 2, 3.2). Before the
  // clock, so a label set in time is never lost to the 7 days.
  queueStep,
  // Lane B: Roman's hints, read every 5 minutes and passed on while awake, at most 3 a week (decided 4.3).
  hintsStep,
  // Lane B: what time alone does to proposals (decided 3.2.7, 3.2.9).
  proposalClockStep,
]

/** Steps that do the work of a step that landed (after the reply step): propose, the map, field notes, acts. */
export const V5_WORK: V5Step[] = [
  // Lane B: a propose step that landed: a proposal, a revision, the end of a trial, or the map (spec v5 3.2, 3.6).
  proposeStep,
  // Lane B: the fact check: drafts start their page reading, finished readings get the second reader (decided 3.4).
  checkStep,
  // Lane B: a trial's day-30 review (spec v5 3.5.2), while awake.
  trialReviewStep,
  // Lane B: the answer to a hint (a reply step on `hint:<id>`).
  hintReplyStep,
]

/** Blocks for the cached system prompt. Built once per tick from what does not change from tick to tick. */
export const V5_SYSTEM_BLOCKS: ((input: { deps: TickDeps; dir: string }) => SystemBlock | null)[] = []

/** Blocks for the decide and morning prompts, after the cache breakpoint. */
export const V5_USER_BLOCKS: ((t: Tick) => UserBlock | null)[] = [
  // Lane B: the waiting hints, to the decide and morning calls only (decided 4.3.4).
  hintsBlock,
]

export const v5On = (t: Pick<Tick, 'config'>): boolean => t.config.v5.on

/** Runs `steps` in order, only while v5 is on. */
export async function runV5(t: Tick, steps: readonly V5Step[]): Promise<void> {
  if (!v5On(t)) return
  for (const step of steps) await step(t)
}

/** Writes the files the v5 steps queued, last one per path winning. Nothing in a dry run. Returns the paths that changed this tick. */
export function writeV5(t: Pick<Tick, 'dir' | 'deps' | 'v5Writes' | 'v5Now'>): string[] {
  if (t.deps.dryRun || t.v5Writes.length === 0) return []
  const last = new Map(t.v5Writes.map((w) => [w.path, w.text]))
  return [...last].filter(([path, text]) => writeText(t.dir, path, text) || t.v5Now?.has(path)).map(([path]) => path)
}

/**
 * Writes one v5 file at once (not in a dry run) and queues it too, so what a paid call produced, or the fact that a post went out, is
 * on disk even if a later part of the tick throws or the process stops (decided 16.6, 16.7).
 */
export function writeV5Now(t: Pick<Tick, 'dir' | 'deps' | 'v5Writes' | 'v5Now'>, w: { path: string; text: string }): void {
  t.v5Writes.push(w)
  if (t.deps.dryRun) return
  writeText(t.dir, w.path, w.text)
  ;(t.v5Now ??= new Set()).add(w.path)
}

/** What each registered builder gives, the nulls left out. */
export const collect = <I, B>(builders: readonly ((input: I) => B | null)[], input: I): B[] => builders.map((b) => b(input)).filter((b): b is B => b !== null)

/**
 * The search call as the tick sees it (spec v5 2.2). Lane A's `SearchSource` replaces this alias when it lands; the shape is the one
 * the coordinator gave: a query in, the results, the searches run and the usage out.
 */
export type SearchSource = (query: string) => Promise<{ results: SearchResult[]; searches: number; usage: Usage }>

/** An act adapter (spec v5 4.1). Lane C's `Adapter` type replaces this alias when it lands. */
export type AdapterSeam = unknown
