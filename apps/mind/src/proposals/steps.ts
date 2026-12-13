import { localDate } from '@forkling/sim'
import type { Proposal } from '@forkling/schema'
import { clampText } from '../decision.ts'
import type { Tick } from '../tick/context.ts'
import { writeV5Now } from '../tick/v5-seams.ts'
import { proposalWrite, QUEST_FILES, questUnreadable } from './quest-state.ts'
import { clockChange, DAY_MS } from './state.ts'
import { mayTry, recordTry } from './quest-mind.ts'
import { PROPOSAL_LIMITS } from '@forkling/schema'

/**
 * Whether a step must wait this tick because a quest file it uses did not read (the third review of #549): unreadable means "do
 * nothing with it", never "empty". Says so in the tick's notes when `what` is given.
 */
export function questWaits(t: Pick<Tick, 'quest' | 'notes'>, which: (keyof typeof QUEST_FILES)[], what?: string, anyFile = false): boolean {
  const bad = which.filter((w) => questUnreadable(t.quest, w, anyFile))
  if (bad.length === 0) return false
  if (what) t.notes.push(`${what} waits: ${bad.map((w) => QUEST_FILES[w]).join(', ')} did not read this tick`)
  return true
}

/** At most once a day, while awake. */
const TOLD_DAILY = { perDay: 1, total: Number.MAX_SAFE_INTEGER, waitMs: 0 }

/**
 * Merge is told, once a day while awake, of each quest file that does not read (the fourth review of #549): it cannot fix one, and
 * Roman has to look. The tick notes say it on every tick.
 */
export function questFilesStep(t: Tick): void {
  const bad = [...(t.quest?.unreadable ?? [])].sort()
  if (bad.length === 0 || t.asleep || !mayTry(t, 'told:unreadable', TOLD_DAILY)) return
  recordTry(t, 'told:unreadable', TOLD_DAILY)
  for (const path of bad.slice(0, 5)) t.justNow.push(`The file ${path} cannot be read; Roman has to look.`)
  if (bad.length > 5) t.justNow.push(`${bad.length - 5} more of my quest files cannot be read either.`)
}

/** Puts a changed proposal into the tick's quest and queues its file. */
export function updateProposal(t: Tick, p: Proposal): void {
  if (!t.quest) return
  t.quest.proposals = [...t.quest.proposals.filter((q) => q.id !== p.id), p].sort((a, b) => a.id.localeCompare(b.id))
  t.v5Writes.push(proposalWrite(p))
}

/** `updateProposal`, with the file written to disk at once (`writeV5Now`): for what a paid call or a post produced. */
export function updateProposalNow(t: Tick, p: Proposal): void {
  if (!t.quest) return
  t.quest.proposals = [...t.quest.proposals.filter((q) => q.id !== p.id), p].sort((a, b) => a.id.localeCompare(b.id))
  writeV5Now(t, proposalWrite(p))
}

/**
 * What time alone does to proposals (decided 3.2.7, 3.2.9), in code, once per tick: a proposal with no label for 7 days counts as
 * later; a trial in review with no label for 7 days ends. Merge is told in its next prompt and the stream keeps it.
 */
/** When the review was posted, or -Infinity when no entry says (then the 2× rule below is due at once, like the clock). */
const reviewedAt = (p: Proposal) => {
  const ms = Date.parse(p.history.filter((h) => h.state === 'review').at(-1)?.at ?? '')
  return Number.isFinite(ms) ? ms : -Infinity
}

export function proposalClockStep(t: Tick): void {
  if (!t.quest || questWaits(t, ['proposals'])) return
  for (const p of t.quest.proposals) {
    const change = clockChange(p, t.nowMs)
    if (!change) continue
    // A proposal whose issue this tick could not read keeps its state: an API failure must never turn a yes into a later. A trial in
    // review is the one exception: twice the limit after its review it ends whatever the read failure, so lost powers cannot live on
    // (the third review of #547); a short outage near day 7 never ends one Roman kept.
    if (t.quest.unread?.has(p.id) && !(p.state === 'review' && t.nowMs >= reviewedAt(p) + 2 * PROPOSAL_LIMITS.noAnswerDays * DAY_MS)) continue
    updateProposal(t, change.proposal)
    const text = `"${clampText(p.title, 60)}": ${change.reason}.`
    t.remember.push({ at: t.nowIso, kind: 'event', text, verb: 'propose' })
    t.justNow.push(text)
    t.notes.push(`proposal ${p.id}: ${change.proposal.state} (${localDate(t.tz, t.nowMs)})`)
  }
}
