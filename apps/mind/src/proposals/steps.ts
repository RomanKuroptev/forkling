import { localDate } from '@forkling/sim'
import type { Proposal } from '@forkling/schema'
import { clampText } from '../decision.ts'
import type { Tick } from '../tick/context.ts'
import { proposalWrite } from './quest-state.ts'
import { clockChange } from './state.ts'

/** Puts a changed proposal into the tick's quest and queues its file. */
export function updateProposal(t: Tick, p: Proposal): void {
  if (!t.quest) return
  t.quest.proposals = [...t.quest.proposals.filter((q) => q.id !== p.id), p].sort((a, b) => a.id.localeCompare(b.id))
  t.v5Writes.push(proposalWrite(p))
}

/**
 * What time alone does to proposals (decided 3.2.7, 3.2.9), in code, once per tick: a proposal with no label for 7 days counts as
 * later; a trial in review with no label for 7 days ends. Merge is told in its next prompt and the stream keeps it.
 */
export function proposalClockStep(t: Tick): void {
  // A tick that could not read Roman's answers leaves the clock alone: an API failure must never turn a yes into a later.
  if (!t.quest || t.quest.answersUnread) return
  for (const p of t.quest.proposals) {
    const change = clockChange(p, t.nowMs)
    if (!change) continue
    updateProposal(t, change.proposal)
    const text = `"${clampText(p.title, 60)}": ${change.reason}.`
    t.remember.push({ at: t.nowIso, kind: 'event', text, verb: 'propose' })
    t.justNow.push(text)
    t.notes.push(`proposal ${p.id}: ${change.proposal.state} (${localDate(t.tz, t.nowMs)})`)
  }
}
