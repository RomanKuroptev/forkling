import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { earnedCapRaiseUsd, monthMoney, type Credit } from '@forkling/schema'
import { localDate } from '@forkling/sim'
import { readProjects } from './builds/projects.ts'
import { daysInMonth, PACE_AHEAD_SHARE, type ModelId } from './budget.ts'
import { readCredits } from './credits.ts'
import { readMindConfig } from './tick/variety.ts'
import { readFieldNotes, readProposals, readWays } from './world.ts'

/**
 * The fast-forward's rules for a v5 world (docs/spec/v5/decided.md section 14). A run reads the switch from its world's
 * `mind/config.json`: with v5 off every rule is today's, unchanged; with it on the old rules change as decided 14 says (Opus is
 * allowed, spend is judged over the whole run, more kinds of thing count as made, searches count in the cap). The judges here are
 * pure over the world's files, the tick log and the run's own records, so each can be proven on a planted world.
 */

const V4_MODELS: readonly ModelId[] = ['claude-haiku-5-5', 'claude-sonnet-5-5']
const V5_MODELS: readonly ModelId[] = [...V4_MODELS, 'claude-opus-5-5']

/** Whether the world has v5 on. A config that does not parse reads as off, as the engine reads it. */
export function v5On(dir: string): boolean {
  return readMindConfig(dir).config.v5.on
}

/** The models a run's calls may use. */
export const allowedModels = (v5: boolean): ReadonlySet<string> => new Set(v5 ? V5_MODELS : V4_MODELS)

/** A v5 run starts Merge's day counter at the run's first day (decided 1.4): `forkling.dayOne`, written over any earlier one. */
export function setDayOne(dir: string, date: string): void {
  const path = join(dir, 'forkling.json')
  const forkling = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  writeFileSync(path, `${JSON.stringify({ ...forkling, dayOne: date }, null, 2)}\n`)
}

/**
 * The effective cap of a month as v5 counts it (spec v5 1.3, decided 6.5): `capUsd`, plus the month's gifts, plus the earned money
 * above the rent (at most $20). Credits count in their own month in the world's time zone. Computed here from lane S's helpers, apart
 * from the guard's own sum, so the run checks the guard rather than repeating it.
 */
export function v5EffectiveCapUsd(capUsd: number, credits: readonly Credit[], month: string, timezone: string): number {
  return capUsd + monthMoney(credits, month, timezone).giftsUsd + earnedCapRaiseUsd(credits, month, timezone)
}

/**
 * The whole run's spend against its pace (coordinator, 8 December): the total must stay within the sum, over the run's days, of
 * each day's share of its month's effective cap, with `PACE_AHEAD_SHARE` of slack. A month turn in the run is counted by each
 * day's own month. Returns the reason the run fails, or null.
 */
export function judgeRunSpend(o: { byDay: readonly { date: string; usd: number | null }[]; days: readonly string[]; capOf: (month: string) => number }): string | null {
  const inRun = new Set(o.days)
  const spent = o.byDay.filter((d) => inRun.has(d.date)).reduce((n, d) => n + (d.usd ?? 0), 0)
  const pace = o.days.reduce((n, date) => n + o.capOf(date.slice(0, 7)) / daysInMonth(date), 0)
  const limit = pace * (1 + PACE_AHEAD_SHARE)
  return spent > limit + 1e-9 ? `the run spent $${spent.toFixed(2)} over ${o.days.length} days, over its pace of $${pace.toFixed(2)} with ${Math.round(PACE_AHEAD_SHARE * 100)}% slack ($${limit.toFixed(2)})` : null
}

/** The effective cap of each month of a run, from the world's ledger cap and its credits at the end of the run. */
export function capOfWorld(dir: string, capUsd: number, timezone: string): (month: string) => number {
  const credits = readCredits(dir)
  return (month) => v5EffectiveCapUsd(capUsd, credits, month, timezone)
}

/**
 * What a v5 world made on each local date, beyond the works and the shape changes the old rule counts (decided 14): a build session,
 * a proposal written or revised, a field note, or a map revision. Map revisions come from the run's own record (`mapRevisions`, the
 * `writtenAt` of every map the run saw), since the world keeps only the latest map.
 */
export function v5MadeByDate(dir: string, timezone: string, mapRevisions: Iterable<string>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const add = (at: string, what: string) => {
    const ms = Date.parse(at)
    if (Number.isNaN(ms)) return
    const date = localDate(timezone, ms)
    out.set(date, [...(out.get(date) ?? []), what])
  }
  for (const p of readProjects(dir).projects) for (const s of p.sessions) add(s.at, `a session on ${p.id}`)
  for (const p of readProposals(dir)) {
    add(p.createdAt, `the proposal ${p.id}`)
    for (const h of p.history ?? []) if (h.state === 'draft' || h.state === 'checking') add(h.at, `a revision of ${p.id}`)
  }
  for (const n of readFieldNotes(dir)) add(n.writtenAt, `the field note ${n.id}`)
  const seen = new Set<string>(mapRevisions)
  const latest = safeWaysAt(dir)
  if (latest) seen.add(latest)
  for (const at of seen) add(at, 'a map revision')
  return out
}

/** The `writtenAt` of the world's map, or null with none (or one that does not fit). */
export function safeWaysAt(dir: string): string | null {
  try {
    return readWays(dir)?.writtenAt ?? null
  } catch {
    return null
  }
}

/** One model call as the run saw it: when, its kind and the tools it carried (decided 14: "a record of every call's tools"). */
export interface CallTools {
  at: string
  kind: string
  tools: readonly string[]
}

/**
 * The tools row of decided 14 (spec v5 2.2.3): no call has a tool, except a `search` call, which has only web search. Returns one rail
 * per call that broke it, at most `max`.
 */
export function judgeTools(calls: readonly CallTools[], max = 5): string[] {
  const out: string[] = []
  for (const c of calls) {
    if (c.tools.length === 0) continue
    const ok = c.kind === 'search' && c.tools.every((t) => t === 'web_search')
    if (!ok) out.push(`${c.at}: a ${c.kind} call carried tools (${c.tools.join(', ')}); only a search call may, and only web search`)
    if (out.length >= max) break
  }
  return out
}
