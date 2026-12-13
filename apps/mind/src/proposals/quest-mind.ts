import { QuestMindState, type QuestTry } from '@forkling/schema'
import type { Tick } from '../tick/context.ts'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { renameOver } from './rename.ts'
import { dirname, join } from 'node:path'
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
export function recordQuestTry(t: Pick<Tick, 'mind' | 'today' | 'nowMs' | 'nowIso' | 'dir' | 'deps' | 'config'>, key: string, rule: TryRule): QuestTry {
  const tr = recordTry(t, key, rule)
  writeQuestNow(t)
  return tr
}

/**
 * The one mid-tick write of mind state (the third check of #545): `mind/state.json` as it is on disk, with ONLY `quest` replaced by
 * the tick's, written whole or not at all (a temporary file renamed over it). No other field of the in-memory mind reaches the disk
 * before the tick's own write, so a booked job id, say, never lands without the cost the budget booked for it. Not in a dry run, never
 * with v5 off. A file that is missing or does not parse is left for the tick's own write.
 */
export function writeQuestNow(t: Pick<Tick, 'mind' | 'dir' | 'deps' | 'config'>): void {
  if (t.deps.dryRun || !t.config.v5.on || !t.mind.quest) return
  const full = join(t.dir, 'mind/state.json')
  // A temporary file left by a process that died mid-write is never committed or read.
  rmSync(`${full}.tmp`, { force: true })
  let onDisk: Record<string, unknown> = {}
  if (existsSync(full)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(full, 'utf8'))
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    onDisk = parsed as Record<string, unknown>
  }
  const text = `${JSON.stringify({ ...onDisk, quest: t.mind.quest }, null, 2)}\n`
  mkdirSync(dirname(full), { recursive: true })
  const tmp = `${full}.tmp`
  let done = false
  try {
    writeFileSync(tmp, text)
    renameOver(tmp, full)
    done = true
  } finally {
    if (!done) rmSync(tmp, { force: true })
  }
}

/** `clearTry`, written to disk at once through `writeQuestNow` (quest only), so a usable answer is never followed by a wait after a crash. */
export function clearQuestTry(t: Pick<Tick, 'mind' | 'dir' | 'deps' | 'config'>, key: string): void {
  if (!questMind(t).tries[key]) return
  clearTry(t, key)
  writeQuestNow(t)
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
