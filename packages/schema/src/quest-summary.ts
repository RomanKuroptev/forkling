import { z } from 'zod'
import { creditKind, type Credit } from './credits.ts'
import type { Goals } from './goals.ts'
import { TOTAL_CAP_USD } from './mind.ts'
import { isRunningTrial, PROPOSAL_LIMITS, type Proposal } from './proposal.ts'

/**
 * The quest numbers in one place (decided 10.1, 6.5 to 6.7): the day, the rent, the trials and what Merge is trying now. The server
 * puts this in `now.json`, the site build writes it as `quest.json`, and the viewer reads either. Pure: time comes in as an argument.
 */

/** The rent: what Merge costs a month, server included. */
export const RENT_USD = TOTAL_CAP_USD
/** Decided 6.6: earned money raises the effective cap by at most this much a month, until a written decision lifts it. */
export const EARNED_RAISE_MAX_USD = 20

const cents = (usd: number) => Math.round(usd * 100) / 100

/** The local date (`YYYY-MM-DD`) of `ms` in an IANA time zone. */
export function localDateIn(timezone: string, ms: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms))
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** Day N (decided 1.4): the local days from `dayOne` to `today`, plus 1. Day 1 is `dayOne` itself. */
export const dayNumber = (dayOne: string, today: string): number => Math.round((dayMs(today) - dayMs(dayOne)) / 86_400_000) + 1

/** The month's money by kind: credits count in the month of their time in the world's time zone (decided 6.4). */
export function monthMoney(credits: readonly Credit[], month: string, timezone: string): { earnedUsd: number; giftsUsd: number; spentUsd: number } {
  const sum = { earned: 0, gift: 0, spent: 0 }
  for (const c of credits) if (localDateIn(timezone, Date.parse(c.at)).slice(0, 7) === month) sum[creditKind(c)] += c.usd
  return { earnedUsd: cents(sum.earned), giftsUsd: cents(sum.gift), spentUsd: cents(sum.spent) }
}

/** Decided 6.5 and 6.6: what earned money adds to the month's cap: what is above the rent after what was spent, at most $20. */
export function earnedCapRaiseUsd(credits: readonly Credit[], month: string, timezone: string): number {
  const m = monthMoney(credits, month, timezone)
  return cents(Math.min(EARNED_RAISE_MAX_USD, Math.max(0, m.earnedUsd - RENT_USD - m.spentUsd)))
}

export const QuestTrial = z
  .object({
    id: z.string().min(1).max(48),
    title: z.string().min(1).max(60),
    measure: z.string().min(1).max(2000),
    /** Day N of 30 of the trial (above 30 while it waits for its review label). */
    day: z.number().int().min(1),
    /** The project that belongs to it, or null. */
    project: z.string().max(48).nullable(),
  })
  .strict()
export type QuestTrial = z.infer<typeof QuestTrial>

export const QuestSummary = z
  .object({
    /** Day N, or null before the fresh start (no `dayOne`). */
    day: z.number().int().min(1).nullable(),
    /** "$X of $23 earned this month". */
    earnedUsd: z.number().min(0),
    /** "Roman pays the rest": max(0, 23 − earned). */
    rentUsd: z.number().min(0),
    /** "+$Y of its own": max(0, earned − 23 − spent), on screen, without the $20 guard. */
    ownUsd: z.number().min(0),
    /** Roman's gifts this month (shown on the quest page as one total, never on the front page). */
    giftsUsd: z.number().min(0),
    spentUsd: z.number().min(0),
    /** What earned money adds to the cap this month: `ownUsd` up to $20. */
    capRaiseUsd: z.number().min(0),
    trials: z.array(QuestTrial).max(PROPOSAL_LIMITS.trials),
    waiting: z.object({ id: z.string().min(1).max(48), title: z.string().min(1).max(60) }).strict().nullable(),
    /** The "trying now" line (decided 10.4). */
    trying: z.string().min(1).max(200),
  })
  .strict()
export type QuestSummary = z.infer<typeof QuestSummary>

/** What `questSummary` reads: the world's files, as they are read today. */
export interface QuestFiles {
  forkling: { dayOne?: string | undefined; timezone: string }
  credits: readonly Credit[]
  proposals: readonly Pick<Proposal, 'id' | 'title' | 'state' | 'measure' | 'trial' | 'sentAt'>[]
  projects: readonly { id: string; proposal?: string | null | undefined }[]
  /** The plan, for the plain line of the step in progress. */
  goals: Pick<Goals, 'today' | 'now'>
}

/** The "trying now" line when nothing else is going on (decided 10.4). */
export const TRYING_SCOUTING = 'scouting ways to earn'

export function questSummary(files: QuestFiles, now: { ms: number }): QuestSummary {
  const tz = files.forkling.timezone
  const today = localDateIn(tz, now.ms)
  const money = monthMoney(files.credits, today.slice(0, 7), tz)
  const own = cents(Math.max(0, money.earnedUsd - RENT_USD - money.spentUsd))
  const trials = files.proposals
    .filter((p) => isRunningTrial(p.state) && p.trial !== null)
    .sort((a, b) => a.trial!.startedOn.localeCompare(b.trial!.startedOn) || a.id.localeCompare(b.id))
    .slice(0, PROPOSAL_LIMITS.trials)
    .map((p) => ({ id: p.id, title: p.title, measure: p.measure, day: Math.max(1, dayNumber(p.trial!.startedOn, today)), project: files.projects.find((x) => x.proposal === p.id)?.id ?? null }))
  const w = files.proposals.find((p) => p.state === 'waiting')
  const waiting = w ? { id: w.id, title: w.title } : null
  const step = files.goals.now ? files.goals.today?.steps[files.goals.now.index] : undefined
  const trying = trials.length > 0 ? trials.map((t) => t.title).join('; ') : waiting ? `waiting for Roman: ${waiting.title}` : (step?.plain ?? TRYING_SCOUTING)
  return {
    day: files.forkling.dayOne ? Math.max(1, dayNumber(files.forkling.dayOne, today)) : null,
    earnedUsd: money.earnedUsd,
    rentUsd: cents(Math.max(0, RENT_USD - money.earnedUsd)),
    ownUsd: own,
    giftsUsd: money.giftsUsd,
    spentUsd: money.spentUsd,
    capRaiseUsd: cents(Math.min(EARNED_RAISE_MAX_USD, own)),
    trials,
    waiting,
    trying: trying.slice(0, 200),
  }
}
