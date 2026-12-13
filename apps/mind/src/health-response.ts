import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Forkling, MindState } from '@forkling/schema'
import { isAsleepAt, localDate, sleepWindow } from '@forkling/sim'
import { creditWarning } from './credit.ts'
import { readHealth } from './ticklog.ts'

/** Merge should be thinking this long after it wakes. Until then the last thought is from last night, and that is no alarm. */
export const WATCHDOG_WAKE_GRACE_MS = 20 * 60_000

/** What `GET /health` says (spec 14.3). The watchdog fails when the last thought is over 20 minutes old while `shouldBeAwake`. */
export interface HealthResponse {
  /** The server answered, which is all this means. The rest is for the watchdog and for Roman. */
  up: true
  now: string
  asleep: boolean
  /** Awake, and past the wake-up grace. */
  shouldBeAwake: boolean
  lastThoughtAt: string | null
  lastTickAt: string | null
  warnings: string[]
  /** Spec-v4 step 3: `ok` when the self-test at start passed inside the sandbox unit; `missing` otherwise (and off the server). */
  sandbox: 'ok' | 'missing'
  /** `empty` while the account's credit is out and the mind backs off its model calls (Roman, 21 Nov); the watchdog fails on it. */
  credit: 'ok' | 'empty'
  /** When the credit ran out and when the next call may go, only while `credit` is `empty`. */
  creditEmptySince?: string
  creditRetryAt?: string
}

const readState = (dir: string): MindState | null => {
  try {
    const parsed = MindState.safeParse(JSON.parse(readFileSync(join(dir, 'mind/state.json'), 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Read from the world on disk, which the loop keeps current, so it works without reaching into the loop. */
export function buildHealthResponse(dir: string, nowMs: number, sandbox: 'ok' | 'missing' = 'missing', serverWarnings: readonly string[] = []): HealthResponse {
  const forkling = Forkling.parse(JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')))
  const today = localDate(forkling.timezone, nowMs)
  const asleep = isAsleepAt(nowMs, { seed: forkling.seed, timezone: forkling.timezone, lateNight: forkling.lateNight })
  const { wakeMs } = sleepWindow(today, forkling.seed, forkling.timezone, forkling.lateNight === today)
  const health = readHealth(dir)
  const state = readState(dir)
  const credit = state?.credit ?? null
  // The state file is newer than health.json (written at most once a minute), so its credit line replaces the one there.
  // The server's own lines first (spec v5: why the open web is off), then health.json's.
  const warnings = [...serverWarnings, ...(health?.warnings ?? []).filter((w) => !w.startsWith('credit empty'))]
  return {
    up: true,
    now: new Date(nowMs).toISOString(),
    asleep,
    shouldBeAwake: !asleep && nowMs >= wakeMs + WATCHDOG_WAKE_GRACE_MS,
    lastThoughtAt: state?.thought?.lastAt ?? null,
    lastTickAt: health?.lastTick.at ?? null,
    warnings: credit ? [creditWarning(credit), ...warnings] : warnings,
    sandbox,
    credit: credit ? 'empty' : 'ok',
    ...(credit ? { creditEmptySince: credit.since, creditRetryAt: credit.retryAt } : {}),
  }
}
