import { readResults } from './build-worker.ts'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Health, TICK_KEEP_DAYS, TickLine, type Goals, type TickStep } from '@forkling/schema'
import { localDate, moodWords } from '@forkling/sim'
import { clampText } from './decision.ts'
import { readWorks } from './builds/works.ts'
import { readDiaries, readWritings } from './novelty-inputs.ts'
import { readRequests, unreadableRequests } from './requests.ts'
import { readTimelineSince } from './stream.ts'
import { buildHealth } from './health.ts'
import type { Tick, TickResult } from './tick/context.ts'
import { round } from './tick/util.ts'
import { writeJson } from './world.ts'

const ticksPath = (date: string) => `mind/ticks/${date}.jsonl`
const HEALTH_PATH = 'mind/health.json'
const PUSH_FAILING = 'push failing'

/** A day's tick lines. A line that does not fit the schema is skipped, never fatal. */
export function readTicks(dir: string, date: string): TickLine[] {
  const full = join(dir, ticksPath(date))
  if (!existsSync(full)) return []
  return readFileSync(full, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((text) => {
      try {
        const parsed = TickLine.safeParse(JSON.parse(text))
        return parsed.success ? [parsed.data] : []
      } catch {
        return []
      }
    })
}

function appendTick(dir: string, date: string, line: TickLine): void {
  const full = join(dir, ticksPath(date))
  mkdirSync(join(full, '..'), { recursive: true })
  appendFileSync(full, `${JSON.stringify(line)}\n`)
}

function daysBefore(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10)
}

/** Deletes tick logs past their keeping time. Returns the paths removed. */
export function pruneTicks(dir: string, today: string): string[] {
  const folder = join(dir, 'mind/ticks')
  if (!existsSync(folder)) return []
  const oldest = daysBefore(today, TICK_KEEP_DAYS - 1)
  const removed: string[] = []
  for (const name of readdirSync(folder)) {
    const day = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1]
    if (day && day < oldest) {
      rmSync(join(folder, name))
      removed.push(`mind/ticks/${name}`)
    }
  }
  return removed
}

/** The last health summary, or null if there is none or it does not fit the schema (it is rebuilt from the next tick). */
export function readHealth(dir: string): Health | null {
  const full = join(dir, HEALTH_PATH)
  if (!existsSync(full)) return null
  try {
    const parsed = Health.safeParse(JSON.parse(readFileSync(full, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** The step in progress, if there is one. */
export function stepOf(goals: Goals): TickStep | null {
  const now = goals.now
  const step = now ? goals.today?.steps[now.index] : undefined
  if (!now || !step) return null
  return { index: now.index, verb: step.verb, ...(step.targetId ? { targetId: clampText(step.targetId, 60) } : {}), startedAt: now.startedAt, until: now.until }
}

/** FNV-1a, enough to tell one plan from another. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Today's plan as a short id that changes when the plan is replaced. */
function planIdOf(goals: Goals): string | null {
  const today = goals.today
  if (!today) return null
  return `${today.date}:${hash(JSON.stringify(today.steps.map((s) => [s.verb, s.targetId ?? null, s.minutes, s.reason])))}`
}

/** What this tick did, as one line. */
function lineFor(t: Tick, result: TickResult, previous: Health | null): TickLine {
  // A window that was not written is counted again by the next tick, so its notes are shown only once.
  const since = previous ? Date.parse(previous.lastTick.at) : -Infinity
  return TickLine.parse({
    at: t.nowIso,
    engine: t.deps.engine ?? 'dev',
    asleep: t.asleep,
    triggers: t.triggers.slice(0, 12).map((x) => ({ kind: x.kind, score: round(x.score, 2) })),
    think: t.thinkKind,
    calls: t.attempts.slice(0, 20),
    notes: t.notes.slice(0, 30).map((n) => clampText(n, 300)),
    stepBefore: stepOf(t.w.goals),
    stepAfter: stepOf(t.goals),
    planId: planIdOf(t.goals),
    mood: moodWords({ mood: t.mood, energy: t.energy }),
    web: { requests: t.fetcher?.log.length ?? 0, refused: t.fetcher?.log.filter((l) => l.outcome === 'not-allowed').length ?? 0 },
    wrote: result.written.slice(0, 60),
    summary: clampText(result.summary, 300),
  })
}

/**
 * Every tick leaves one line in `mind/ticks/` and refreshes `mind/health.json`, even a tick that changed nothing in the
 * world. These are the only files a quiet tick writes. A dry run writes nothing.
 */
/** The places, requests and last week's steps the place nudges are measured from (spec 12.3). Read-only: nothing here changes a place. */
export function placeNudgeInputs(t: Tick, timeline: readonly { at: string; verb: string; targetId?: string | undefined }[] = readTimelineSince(t.dir, t.today, 7)) {
  const tz = t.sleepOpts.timezone
  return {
    places: t.places.map((p) => ({ id: p.id, name: p.name, purpose: p.purpose, founded: p.founded, lastCareAt: p.state.lastCareAt, closed: p.state.closed !== null, chunk: p.chunk })),
    requests: readRequests(t.dir).map((r) => ({ id: r.id, kind: r.kind, name: r.name, purpose: r.purpose, written: r.written, chunk: r.chunk })),
    steps: timeline.map((s) => ({ at: s.at, verb: s.verb, ...(s.targetId ? { targetId: s.targetId } : {}) })),
    dayOf: (iso: string) => localDate(tz, Date.parse(iso)),
  }
}

/** The steps and build attempts of the last 7 days, for the weekly health check (spec 9.6). A build counts as failed if it failed or ended in the scrap bin. */
function weekInputs(t: Tick, timeline: readonly { at: string; verb: string }[]) {
  const since = t.nowMs - 7 * 86_400_000
  const results = readResults(t.dir).filter((r) => Date.parse(r.at) > since)
  return {
    steps: timeline.map((s) => ({ verb: s.verb, at: s.at })),
    builds: { total: results.length, failed: results.filter((r) => r.status === 'failed' || r.workStatus === 'scrap').length },
  }
}

export function logTick(t: Tick, result: TickResult): TickResult {
  if (t.deps.dryRun) return result
  const previous = readHealth(t.dir)
  // The loop ticks every 10 seconds: a quiet tick leaves no line until the last one is `logEveryMs` old.
  const quiet = t.deps.logEveryMs
  const eventful = result.changed || t.attempts.length > 0 || t.triggers.length > 0
  if (quiet !== undefined && previous && !eventful && t.nowMs - Date.parse(previous.lastTick.at) < quiet && !!t.deps.pushFailing === previous.warnings.includes(PUSH_FAILING)) return result
  const line = lineFor(t, result, previous)
  appendTick(t.dir, t.today, line)
  pruneTicks(t.dir, t.today)
  // The last 7 days of the timeline are read once for both the place nudges and the weekly check.
  const timeline = readTimelineSince(t.dir, t.today, 7)
  writeJson(t.dir, HEALTH_PATH, buildHealth(previous, line, { today: t.today, nowMs: t.nowMs, goals: t.goals, mind: t.mind, budget: t.budget, credits: t.credits, sources: t.sources, pushFailing: !!t.deps.pushFailing, works: readWorks(t.dir), badRequests: unreadableRequests(t.dir), badQuestFiles: [...(t.quest?.unreadable ?? [])], texts: { writings: readWritings(t.dir), diaries: readDiaries(t.dir) }, doorDays: t.mind.doorDays ?? [], placeNudges: placeNudgeInputs(t, timeline), week: weekInputs(t, timeline) }))
  return { ...result, logged: true }
}
