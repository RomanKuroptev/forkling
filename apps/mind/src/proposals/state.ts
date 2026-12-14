import { HINT_LIMITS, PROPOSAL_LIMITS, PROPOSE_WAYS, isRunningTrial, type FieldNote, type Hints, type Proposal, type ProposalState, type WaysMap } from '@forkling/schema'
import { localDate, type FieldNotesContext, type HintsContext, type ProposalsContext } from '@forkling/sim'

/**
 * The rules of proposals that code keeps (decided 3.2, 4.1, 4.2, 4.3), as pure functions of the files and the clock. Nothing here
 * chooses what Merge does: it says what state a proposal is in, and what the plan check needs to know.
 */

export const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

/** The states that end a trial: its powers go and the map is due again (decided 4.1.1). */
const TRIAL_ENDS: readonly ProposalState[] = ['dropped', 'ended']

/** When the latest trial ended (ms), or null when none has. Read from each proposal's history. */
export function latestTrialEnd(proposals: readonly Proposal[]): number | null {
  let latest: number | null = null
  for (const p of proposals) {
    for (const h of p.history) {
      if (!TRIAL_ENDS.includes(h.state)) continue
      const at = Date.parse(h.at)
      if (Number.isFinite(at) && (latest === null || at > latest)) latest = at
    }
  }
  return latest
}

/**
 * Why the map is due (decided 4.1.1, 4.1.2), or null when it is not: `first` when it is missing, `trial-ended` when it is older than
 * the latest trial end. There is no other rule: a map never falls due by its age alone. The one rule behind the plan check's refusal,
 * the propose step's, the scout call's first line and what Merge is told in its decide and morning calls.
 */
export function mapDueWhy(ways: WaysMap | null, proposals: readonly Proposal[]): 'first' | 'trial-ended' | null {
  if (!ways) return 'first'
  const end = latestTrialEnd(proposals)
  return end !== null && Date.parse(ways.writtenAt) < end ? 'trial-ended' : null
}

/** The map is due (decided 4.1.1, 4.1.2): it is missing, or older than the latest trial end. */
export const mapDue = (ways: WaysMap | null, proposals: readonly Proposal[]): boolean => mapDueWhy(ways, proposals) !== null

/**
 * Roman commented on a waiting proposal since it was sent (decided 3.2.4): only then may it be revised. Read from the comments the
 * issue queue keeps on the proposal; a proposal with none has had no comment.
 */
export function romanCommented(p: Proposal): boolean {
  // `at` is when the comment was made, never when it was edited (the review of #542).
  const sent = p.sentAt ? Date.parse(p.sentAt) : null
  return (p.comments ?? []).some((c) => sent === null || Date.parse(c.at) > sent)
}

/** A recent step, as `mind/state.json` keeps them. */
export interface RecentStep {
  verb: string
  targetId?: string | undefined
  at: string
}

/**
 * How many new or revised proposals, and how many map revisions, were started today (decided 3.3.1). From the steps started today and
 * from the files, whichever says more, so neither a short `recent` nor a step still running can open a second slot. A propose step that
 * ends a running trial uses no slot.
 */
export function slotsUsedToday(input: { proposals: readonly Proposal[]; ways: WaysMap | null; recent: readonly RecentStep[]; tz: string; today: string }): { proposedToday: number; mapToday: number } {
  const { proposals, ways, recent, tz, today } = input
  const onToday = (iso: string) => {
    const ms = Date.parse(iso)
    return Number.isFinite(ms) && localDate(tz, ms) === today
  }
  const running = (target: string) => proposals.some((p) => isRunningTrial(p.state) && (p.id === target || p.title.toLowerCase() === target.toLowerCase()))
  const steps = recent.filter((r) => r.verb === 'propose' && r.targetId && onToday(r.at))
  const mapSteps = steps.filter((r) => r.targetId === PROPOSE_WAYS).length
  const proposeSteps = steps.filter((r) => r.targetId !== PROPOSE_WAYS && !running(r.targetId!)).length
  const drafted = proposals.filter((p) => p.history.some((h) => h.state === 'draft' && onToday(h.at)) || (p.history.length === 0 && onToday(p.createdAt))).length
  return { proposedToday: Math.max(proposeSteps, drafted), mapToday: Math.max(mapSteps, ways && onToday(ways.writtenAt) ? 1 : 0) }
}

/** What the plan check needs about proposals (lane S's `ProposalsContext`). */
export function proposalsContext(input: { proposals: readonly Proposal[]; ways: WaysMap | null; recent: readonly RecentStep[]; tz: string; today: string }): ProposalsContext {
  return {
    known: input.proposals.map((p) => ({ id: p.id, title: p.title, state: p.state, answeredAt: p.answeredAt, romanCommented: romanCommented(p) })),
    mapDue: mapDue(input.ways, input.proposals),
    ...slotsUsedToday(input),
  }
}

/** What the plan check needs about field notes (decided 4.2.3, 4.2.5). */
export function fieldNotesContext(input: { notes: readonly FieldNote[]; proposals: readonly Proposal[]; ways: WaysMap | null; nowMs: number }): FieldNotesContext {
  const weekAgo = input.nowMs - 7 * DAY_MS
  const publishedThisWeek = input.notes.filter((n) => n.state === 'published' && n.checkedAt !== null && Date.parse(n.checkedAt) > weekAgo).length
  return {
    publishedThisWeek,
    inWork: input.notes.some((n) => n.state === 'checking'),
    from: new Set([...input.proposals.map((p) => p.id), ...(input.ways ? [PROPOSE_WAYS] : [])]),
  }
}

/**
 * What the plan check needs about hints (decided 4.3.3): passed on and unanswered, and those waiting `HINT_LIMITS.dueHours` or more.
 * A hint whose reply tries are spent (`spent`) is never overdue: the plan check stops asking for a reply Merge can no longer make
 * (the third review of #549).
 */
export function hintsContext(hints: Hints, nowMs: number, spent: (id: number) => boolean = () => false): HintsContext {
  const waiting = hints.filter((h) => h.passedAt !== null && h.answer === null)
  const target = (id: number) => `hint:${id}`
  return {
    waiting: new Set(waiting.map((h) => target(h.id))),
    overdue: new Set(waiting.filter((h) => !spent(h.id) && nowMs - Date.parse(h.passedAt!) >= HINT_LIMITS.dueHours * HOUR_MS).map((h) => target(h.id))),
  }
}

/** One change the clock made to a proposal, with its reason for the history and the stream. */
export interface ClockChange {
  proposal: Proposal
  reason: string
}

const withHistory = (p: Proposal, at: string, state: ProposalState, reason: string): Proposal => ({ ...p, state, history: [...p.history, { at, state, reason }].slice(-30) })

/**
 * What time alone does to a proposal (decided 3.2.7, 3.2.9): a proposal waiting 7 days with no label is treated as `later`, from the
 * day the 7 days ran out; a trial in review with no label 7 days after its review ends, and its powers go. Null when nothing changes.
 */
export function clockChange(p: Proposal, nowMs: number): ClockChange | null {
  const limit = PROPOSAL_LIMITS.noAnswerDays * DAY_MS
  if (p.state === 'waiting' && p.sentAt) {
    const due = Date.parse(p.sentAt) + limit
    if (nowMs >= due) {
      const at = new Date(due).toISOString()
      const reason = `no answer in ${PROPOSAL_LIMITS.noAnswerDays} days, so it counts as later`
      return { proposal: { ...withHistory(p, at, 'later', reason), answeredAt: at }, reason }
    }
  }
  if (p.state === 'review') {
    const reviewed = p.history.filter((h) => h.state === 'review').at(-1)
    const due = reviewed ? Date.parse(reviewed.at) + limit : NaN
    // A review with no review entry (or one whose time does not read) has no start to count from: it is due now (the fourth review
    // of #547), so its powers never outlive a lost history.
    if (!Number.isFinite(due) || nowMs >= due) {
      const at = new Date(Number.isFinite(due) ? due : nowMs).toISOString()
      const reason = `no label ${PROPOSAL_LIMITS.noAnswerDays} days after the review, so the trial ended`
      return { proposal: { ...withHistory(p, at, 'ended', reason), endReason: reason }, reason }
    }
  }
  return null
}
