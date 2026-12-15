import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRunningTrial, localDateIn, PROPOSAL_LIMITS, type AdapterId, type Power, type Powers, type Proposal } from '@forkling/schema'
import { writePowers } from '../tick/write.ts'
import { readPowers, readProposalsChecked } from '../world.ts'
import { testAdapterIds, v5OnIn, type Adapter } from './adapter.ts'

/**
 * Powers (decided 5.5). `mind/powers.json` is derived from the proposal files, which lane B's queue writes from Roman's labels. A power is
 * granted only from `granted`: the needs as they stood when Roman's yes was read, written once by that code. A proposal's current `needs`
 * never grant anything, so a need added after the yes is never granted. A trial in trial or review holds its powers as `trial`, `kept` as
 * `kept`; `dropped`, `ended`, `no`, a proposal that is gone, or an adapter no longer in `granted` revokes. A power is one adapter for one
 * proposal, so revoking one trial's power leaves the same adapter granted while another running trial holds it. A revoked power never
 * comes back on its own: that would take a new proposal and a new yes. A power granted through a test adapter (`testAdapters`, from the
 * adapters' own mark) is written with `test: true`; a power already in the file is never given the mark or loses it.
 */
export function syncPowers(
  proposals: readonly Pick<Proposal, 'id' | 'state' | 'granted' | 'trial'>[],
  powers: Powers,
  nowIso: string,
  o: { unreadable?: readonly string[]; today?: string; testAdapters?: readonly string[] } = {},
): Powers {
  const today = o.today ?? nowIso.slice(0, 10)
  // A trial whose dates reach further than one trial from today cannot be trusted (the schema bounds them from its start, but not its
  // start from today): it counts as unreadable, so it grants nothing new and its power waits on the unreadable clock.
  const untrusted = proposals.filter((p) => !datesTrusted(p, today)).map((p) => p.id)
  const byId = new Map(proposals.filter((p) => datesTrusted(p, today)).map((p) => [p.id, p]))
  const unreadable = new Set([...(o.unreadable ?? []), ...untrusted])
  const next: Powers = powers.map((power) => {
    if (power.state === 'revoked') return withoutClock(power)
    // A file that is there but cannot be read is not a proposal that is gone: the power is not revoked at once, but it is not usable
    // (the queue sends nothing under it), and after UNREADABLE_DAYS of unreadable reads in a row it is revoked for good.
    if (unreadable.has(power.proposal) && !byId.has(power.proposal)) {
      const since = power.unreadableSince ?? nowIso
      if (Date.parse(nowIso) - Date.parse(since) >= UNREADABLE_DAYS * DAY_MS) return withoutClock({ ...power, state: 'revoked' })
      return { ...power, unreadableSince: since }
    }
    const p = byId.get(power.proposal)
    if (!p || !isRunningTrial(p.state) || !(p.granted ?? []).includes(power.adapter) || pastBackstop(p, today)) return withoutClock({ ...power, state: 'revoked' })
    return withoutClock({ ...power, state: p.state === 'kept' ? 'kept' : 'trial' })
  })
  for (const p of byId.values()) {
    if (!isRunningTrial(p.state) || pastBackstop(p, today)) continue
    for (const adapter of p.granted ?? []) {
      if (next.some((x) => x.adapter === adapter && x.proposal === p.id)) continue
      next.push({ adapter, proposal: p.id, grantedAt: nowIso, state: p.state === 'kept' ? 'kept' : 'trial', approvalsInARow: 0, ...(o.testAdapters?.includes(adapter) ? { test: true as const } : {}) })
    }
  }
  return next
}

const DAY_MS = 24 * 60 * 60 * 1000
/** The days a trial's file may stay unreadable before its powers are revoked for good: it has no dates for the backstop meanwhile. */
export const UNREADABLE_DAYS = 7

function withoutClock(power: Power): Power {
  if (power.unreadableSince === undefined) return power
  const { unreadableSince: _, ...rest } = power
  return rest
}

/** The days after a trial's end (its current `endsOn`, so a kept trial counts from its new end) after which its powers end by date. */
export const BACKSTOP_DAYS = 3 * PROPOSAL_LIMITS.noAnswerDays

/**
 * The backstop by date (after #547's review): a trial's powers are not usable once today is later than its `endsOn` plus 21 days,
 * whatever its state says. It covers a trial clock that has not run, for example right after v5 is switched on again while Merge sleeps.
 */
export function pastBackstop(p: Pick<Proposal, 'trial'>, today: string): boolean {
  if (!p.trial) return false
  const last = new Date(Date.parse(`${p.trial.endsOn}T00:00:00Z`) + BACKSTOP_DAYS * DAY_MS).toISOString().slice(0, 10)
  return today > last
}

/** Whether a trial's dates can be trusted today: its end is at most one trial (30 days) after today. No dates, nothing to trust. */
export function datesTrusted(p: Pick<Proposal, 'trial'>, today: string): boolean {
  if (!p.trial) return true
  const furthest = new Date(Date.parse(`${today}T00:00:00Z`) + PROPOSAL_LIMITS.trialDays * DAY_MS).toISOString().slice(0, 10)
  return p.trial.endsOn <= furthest
}

/** Whether today is after the trial's current end: from then until the review has run, every act of it needs Roman's own yes. */
export const pastEnd = (p: Pick<Proposal, 'trial'>, today: string): boolean => p.trial !== null && today > p.trial.endsOn

/**
 * The forkling's time zone for the acts (`forkling.json`): Europe/Stockholm when the file or its `timezone` is missing, and null when
 * the file cannot be read or names a zone that does not work. Null fails closed: no power changes, no act is sent, no act is drafted.
 */
export function zoneOf(dir: string): string | null {
  const path = join(dir, 'forkling.json')
  let tz: unknown
  try {
    tz = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { timezone?: unknown } | null)?.timezone : undefined
  } catch {
    return null
  }
  if (tz === undefined || tz === null || tz === '') return 'Europe/Stockholm'
  if (typeof tz !== 'string') return null
  try {
    localDateIn(tz, 0)
    return tz
  } catch {
    return null
  }
}

/** Today in the forkling's zone (`zoneOf`), or null when the zone cannot be known. The one "today" of the act queue, powers and drafts. */
export function todayIn(dir: string, nowIso: string): string | null {
  const tz = zoneOf(dir)
  return tz === null ? null : localDateIn(tz, Date.parse(nowIso))
}

/** Whether an adapter is granted: held by at least one power in trial or kept. */
export const isGranted = (powers: Powers, adapter: AdapterId): boolean => powers.some((p) => p.adapter === adapter && p.state !== 'revoked')

/** Whether an adapter is granted for one trial in particular: an act belongs to the trial whose yes granted its adapter. */
export const isGrantedFor = (powers: Powers, adapter: AdapterId, proposal: string): boolean => powers.some((p) => p.adapter === adapter && p.proposal === proposal && p.state !== 'revoked')

/** The granted adapters, each once, sorted. */
export const grantedAdapters = (powers: Powers): AdapterId[] => [...new Set(powers.filter((p) => p.state !== 'revoked').map((p) => p.adapter))].sort()

/**
 * The intake step: reads the proposals and `mind/powers.json`, writes the powers when they changed. Returns whether the file changed.
 * `adapters` are the engine's (the queue's), read only for which of them are test adapters.
 */
export function syncPowersStep(dir: string, nowIso: string, adapters: Readonly<Record<string, Pick<Adapter, 'test'>>> = {}): boolean {
  if (!v5OnIn(dir)) return false
  const { proposals, unreadable, blind } = readProposalsChecked(dir)
  const today = todayIn(dir, nowIso)
  // Fail closed: when the proposals cannot all be opened, or today cannot be known, no power is granted and none changes.
  if (blind || today === null) return false
  const before = readPowers(dir)
  const after = syncPowers(proposals, before, nowIso, { unreadable, today, testAdapters: testAdapterIds(adapters) })
  return JSON.stringify(before) === JSON.stringify(after) ? false : writePowers(dir, after)
}
