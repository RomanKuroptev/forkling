import { QuestMindState, type QuestTry } from '@forkling/schema'
import type { Tick } from '../tick/context.ts'
import { writeJson } from '../world.ts'
import { localDate } from '@forkling/sim'

/**
 * The quest's clocks and counts in `mind/state.json` (`MindState.quest`), so a restart forgets nothing: the polls, the day's check
 * fetches, and the tries of paid calls whose answer was not usable. Everything here runs on the tick's clock.
 */

/** Check fetches a local day (decided 3.4.4), the map's included. */
export const CHECK_FETCHES_A_DAY = 15

export function questMind(t: Pick<Tick, 'mind'>): QuestMindState {
  t.mind.quest ??= QuestMindState.parse({})
  return t.mind.quest
}

/** Whether a poll named `name` is due: `everyMs` since its last run, or the clock went back. Marks it run when it is. */
export function pollDue(t: Pick<Tick, 'mind' | 'nowMs' | 'nowIso'>, name: string, everyMs: number): boolean {
  const q = questMind(t)
  const last = q.polls[name] ? Date.parse(q.polls[name]) : NaN
  if (Number.isFinite(last) && t.nowMs >= last && t.nowMs - last < everyMs) return false
  q.polls[name] = t.nowIso
  return true
}

/** Check fetches left today. */
export function fetchesLeft(t: Pick<Tick, 'mind' | 'today'>): number {
  const f = questMind(t).fetches
  return CHECK_FETCHES_A_DAY - (f && f.day === t.today ? f.count : 0)
}

/** Uses one check fetch; false (and nothing used) when the day's are gone. */
export function useFetch(t: Pick<Tick, 'mind' | 'today'>): boolean {
  if (fetchesLeft(t) <= 0) return false
  const q = questMind(t)
  q.fetches = { day: t.today, count: (q.fetches?.day === t.today ? q.fetches.count : 0) + 1 }
  return true
}

/** The rule for retrying a paid call that gave nothing usable (the reviews' shared finding): tries a day, tries in all, the wait between. */
export interface TryRule {
  perDay: number
  total: number
  waitMs: number
}

/** Whether a paid call under `key` may be made now. A key with no record may. */
export function mayTry(t: Pick<Tick, 'mind' | 'today' | 'nowMs'>, key: string, rule: TryRule): boolean {
  const tr = questMind(t).tries[key]
  if (!tr) return true
  if (tr.total >= rule.total) return false
  if (tr.day === t.today && tr.today >= rule.perDay) return false
  return !(tr.nextAt && t.nowMs < Date.parse(tr.nextAt))
}

/** Whether the tries under `key` are used up for good. */
export const triesSpent = (t: Pick<Tick, 'mind'>, key: string, rule: TryRule): boolean => (questMind(t).tries[key]?.total ?? 0) >= rule.total

/** Records a try BEFORE the call is made, so a crash or a failure is never retried at once. */
export function recordTry(t: Pick<Tick, 'mind' | 'today' | 'nowMs' | 'nowIso'>, key: string, rule: TryRule): QuestTry {
  const q = questMind(t)
  const old = q.tries[key]
  const next: QuestTry = {
    day: t.today,
    today: (old?.day === t.today ? old.today : 0) + 1,
    total: (old?.total ?? 0) + 1,
    lastAt: t.nowIso,
    nextAt: new Date(t.nowMs + rule.waitMs).toISOString(),
  }
  // The record stays bounded: the oldest keys go first.
  const keys = Object.keys(q.tries)
  if (!old && keys.length >= 200) delete q.tries[keys.sort((a, b) => q.tries[a]!.lastAt.localeCompare(q.tries[b]!.lastAt))[0]!]
  q.tries[key] = next
  return next
}

/**
 * `recordTry`, then `mind/state.json` written at once (not in a dry run), so a call that throws or a process that dies before the
 * tick's own write still leaves the try booked. Every paid quest call books its try with this (the review of #545).
 */
export function recordQuestTry(t: Pick<Tick, 'mind' | 'today' | 'nowMs' | 'nowIso' | 'dir' | 'deps'>, key: string, rule: TryRule): QuestTry {
  const tr = recordTry(t, key, rule)
  if (!t.deps.dryRun) writeJson(t.dir, 'mind/state.json', t.mind)
  return tr
}

/** `clearTry`, written to disk at once like `recordQuestTry`, so a usable answer is never followed by a wait after a crash. */
export function clearQuestTry(t: Pick<Tick, 'mind' | 'dir' | 'deps'>, key: string): void {
  if (!questMind(t).tries[key]) return
  clearTry(t, key)
  if (!t.deps.dryRun) writeJson(t.dir, 'mind/state.json', t.mind)
}

/** Ends a round of tries under `key`: its total starts again, but the day's count and the wait stay, so a revision buys no extra try. */
export function endRound(t: Pick<Tick, 'mind'>, key: string): void {
  const tr = questMind(t).tries[key]
  if (tr) questMind(t).tries[key] = { ...tr, total: 0 }
}

/** True at most once a local day for `name` (a wait that would otherwise be said every tick). One poll entry per name. */
export function onceADay(t: Pick<Tick, 'mind' | 'today' | 'nowIso' | 'tz'>, name: string): boolean {
  const q = questMind(t)
  const last = q.polls[name]
  if (last && localDate(t.tz, Date.parse(last)) === t.today) return false
  q.polls[name] = t.nowIso
  return true
}

/** Forgets the tries under `key` (the call gave a usable answer, or what it was for is gone). */
export function clearTry(t: Pick<Tick, 'mind'>, key: string): void {
  delete questMind(t).tries[key]
}
