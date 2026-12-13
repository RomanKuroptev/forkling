import {
  Forkling,
  formatFieldNote,
  formatProposal,
  formatRequest,
  formatSelfRequest,
  type Act,
  type Audience,
  type FieldNote,
  type Goals,
  type Hints,
  type Intention,
  type MindState,
  type Powers,
  type Proposal,
  type ProposalCheck,
  type SearchDay,
  type WaysMap,
} from '@forkling/schema'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { toRepoIntention } from '@forkling/sim'
import { renameOver } from '../proposals/rename.ts'
import { renderPlan } from '../plan-page.ts'
import { catchUpJournal, pruneBudgetJournal } from '../budget.ts'
import { appendStream, appendTimeline, prune } from '../stream.ts'
import { formatReviewNote, REVIEW_NOTES_DIR, V5_PATHS, writeBytes, writeJson, writeText, type ReviewNote } from '../world.ts'
import type { Tick, TickResult } from './context.ts'
import { pageHistoryPath } from './page.ts'
import { aboutHistoryPath, renderAboutHistory } from './weekly.ts'
import { epochOf, round, same } from './util.ts'

/**
 * Running totals the tick adds to from the replayed body (the time on a step, the times it was broken off) are written
 * only when something else is. The next tick's tally starts at the last write, so the stretch in between is counted
 * once, and a quiet tick leaves the world's files alone.
 */
const withoutWorked = (g: Goals): Goals => {
  if (!g.now) return g
  const { workedSec: _worked, ...now } = g.now
  return { ...g, now }
}
const withoutBrokenOff = (m: MindState): Omit<MindState, 'brokenOff'> => {
  const { brokenOff: _broken, ...rest } = m
  return rest
}

/** Wake, bedtime and the body: written when something happened, or once per half hour so the repo stays fresh. */
export function writeWorld(t: Tick): TickResult {
  // Under v5 a build session may have journalled calls since this tick's last booking: they are folded in before budget.json is written,
  // so it is current and its journal lines can be pruned (a line left above journalN is folded by the next tick anyway). After a failed
  // append, this passes its number, so the budget.json written counts it and appends start again after the prune.
  if (t.budgetJournal) t.budget = catchUpJournal(t.budgetJournal, t.budget)
  const { dir, deps, w, forkling, goals, mind, budget, beliefs, interests, asleep, nowMs, nowIso, today, parts } = t
  if (asleep !== forkling.asleep) parts.push(asleep ? 'went to bed' : 'woke up')
  const goalsChanged = !same(withoutWorked(goals), withoutWorked(w.goals))
  const mindChanged = !same(withoutBrokenOff(mind), withoutBrokenOff(w.mindState))
  const workedChanged = goals.now?.workedSec !== w.goals.now?.workedSec
  const brokenOffChanged = !same(mind.brokenOff, w.mindState.brokenOff)
  // Compared with the ledger as stored on disk, not the folded one: a fold that booked lines or moved only journalN (or cleared a stored
  // problem) is written too, otherwise the prune keeps every line and `too long` never clears (lane C's rule 6). With v5 off there is
  // no journal, the fold returns the stored ledger itself, and this is the comparison it always was.
  const budgetChanged = !same(budget, w.budgetOnDisk)
  const beliefsChanged = !same(beliefs, w.beliefs)
  const interestsChanged = !same(interests, w.interests)
  const wantsChanged = !same(t.wants, w.wants.wants)
  const visitorsChanged = !same(t.visitors, w.visitors)
  const sourcesChanged = !same(t.sources, w.sources)
  const writeBody =
    t.started !== null ||
    goalsChanged ||
    mindChanged ||
    asleep !== forkling.asleep ||
    t.mood !== forkling.mood ||
    t.energy !== forkling.energy ||
    t.lateNight !== forkling.lateNight ||
    epochOf(nowMs) !== epochOf(Date.parse(forkling.lastTickAt))

  const written: string[] = []
  if (!deps.dryRun) {
    const { body, mood, energy, lateNight } = t
    if (writeBody) {
      const active = goals.now && goals.today?.steps[goals.now.index]
      const bodyIntention = toRepoIntention(body.intention)
      const inPack = t.pack.actions.some((a) => a.id === bodyIntention.type)
      // A step the mind is focused on keeps its own reason and link; anything else the body chose keeps the pack's.
      const onStep = active && inPack && bodyIntention.type === active.verb && nowMs < Date.parse(goals.now!.until)
      const intention: Intention =
        t.started ??
        (onStep
          ? { ...bodyIntention, reason: active.reason, goalRef: `today:${goals.now!.index}` }
          : inPack
            ? bodyIntention
            : forkling.intention)
      const next = Forkling.parse({
        ...forkling,
        position: [round(body.pos.x, 2), 0, round(body.pos.z, 2)],
        mood: round(mood, 3),
        energy: round(energy, 3),
        intention,
        asleep,
        ...(lateNight ? { lateNight } : {}),
        lastTickAt: nowIso,
      })
      if (writeJson(dir, 'forkling.json', next)) written.push('forkling.json')
    }
    if ((goalsChanged || (writeBody && workedChanged)) && writeJson(dir, 'mind/goals.json', goals)) written.push('mind/goals.json')
    // brain/budget.json goes to disk BEFORE mind/state.json, which holds jobs.seen: a throw between the two then counts a job's cost
    // again at worst, never loses it (lane C's rule 5). `written` keeps its old order, so the tick log reads as before.
    const budgetWritten = budgetChanged && writeJson(dir, 'brain/budget.json', budget)
    if ((mindChanged || (writeBody && brokenOffChanged)) && writeJson(dir, 'mind/state.json', mind)) written.push('mind/state.json')
    if (budgetWritten) written.push('brain/budget.json')
    if (beliefsChanged && writeJson(dir, 'memory/beliefs.json', beliefs)) written.push('memory/beliefs.json')
    if (interestsChanged && writeJson(dir, 'brain/interests.json', interests)) written.push('brain/interests.json')
    if (wantsChanged && writeJson(dir, 'mind/wants.json', { wants: t.wants })) written.push('mind/wants.json')
    if (sourcesChanged && writeJson(dir, 'mind/sources.json', t.sources)) written.push('mind/sources.json')
    for (const trail of t.newTrails) if (writeJson(dir, `trails/${trail.id}.json`, trail)) written.push(`trails/${trail.id}.json`)
    for (const souvenir of t.newSouvenirs) if (writeJson(dir, `souvenirs/${souvenir.id}.json`, souvenir)) written.push(`souvenirs/${souvenir.id}.json`)
    for (const work of t.newWorks) {
      const base = `works/${work.meta.id}`
      if (writeText(dir, `${base}/index.html`, work.html)) written.push(`${base}/index.html`)
      if (writeJson(dir, `${base}/meta.json`, work.meta)) written.push(`${base}/meta.json`)
      if (work.thumb && writeBytes(dir, `${base}/thumb.png`, work.thumb)) written.push(`${base}/thumb.png`)
    }
    for (const place of t.placeUpdates) if (writeJson(dir, `places/${place.id}.json`, place)) written.push(`places/${place.id}.json`)
    for (const s of t.souvenirUpdates) if (writeJson(dir, `souvenirs/${s.id}.json`, s)) written.push(`souvenirs/${s.id}.json`)
    for (const meta of t.workUpdates) if (writeJson(dir, `works/${meta.id}/meta.json`, meta)) written.push(`works/${meta.id}/meta.json`)
    for (const job of t.newJobs) if (writeJson(dir, `mind/builds/${job.id}.json`, job)) written.push(`mind/builds/${job.id}.json`)
    for (const request of t.newRequests) if (writeText(dir, `requests/${request.id}.md`, formatRequest(request))) written.push(`requests/${request.id}.md`)
    for (const wish of t.wishUpdates) if (writeJson(dir, `wishes/${wish.id}.json`, wish)) written.push(`wishes/${wish.id}.json`)
    if (t.planPage && writeText(dir, `notebook/plans/${today}.md`, renderPlan(today, goals))) written.push(`notebook/plans/${today}.md`)
    for (const page of t.notebook) if (writeText(dir, page.path, page.text)) written.push(page.path)
    if (t.aboutWrite) {
      if (writeText(dir, 'self/about.md', `${t.aboutWrite.text}\n`)) written.push('self/about.md')
      const history = aboutHistoryPath(today)
      if (writeText(dir, history, renderAboutHistory(today, t.aboutWrite))) written.push(history)
    }
    if (visitorsChanged && writeJson(dir, 'memory/visitors.json', t.visitors)) written.push('memory/visitors.json')
    for (const n of t.noteUpdates) if (writeJson(dir, `notes/${n.id}.json`, n)) written.push(`notes/${n.id}.json`)
    if (t.selfRequest) {
      const request = `self/requests/${t.selfRequest.date}.md`
      if (writeText(dir, request, formatSelfRequest({ body: t.selfRequest.body, kind: t.selfRequest.kind, title: t.selfRequest.title, status: 'open' }))) written.push(request)
    }
    if (t.pageWrite) {
      const body = `${t.pageWrite.text}\n`
      if (writeText(dir, 'self/page.md', body)) written.push('self/page.md')
      const history = pageHistoryPath(t.pageWrite.at)
      if (writeText(dir, history, body)) written.push(history)
    }
    if (t.journal && writeText(dir, `journal/${t.journal.date}.md`, t.journal.text)) written.push(`journal/${t.journal.date}.md`)
    if (t.summaryNext && writeText(dir, 'memory/summary.md', t.summaryNext)) written.push('memory/summary.md')
    if (t.remember.length > 0) {
      appendStream(dir, today, t.remember)
      written.push(`memory/stream/${today}.jsonl`)
    }
    if (t.steps.length > 0) {
      for (const entry of t.steps) appendTimeline(dir, today, entry)
      written.push(`memory/timeline/${today}.jsonl`)
    }
    // A new morning clears out streams past their keeping time.
    if (!asleep && forkling.asleep) written.push(...prune(dir, today))
    // Only after brain/budget.json was written in this writeWorld: the prune drops the lines that file on disk counts (lane C's rule 7).
    if (budgetChanged) {
      try {
        pruneBudgetJournal(dir)
      } catch (e) {
        // Never fatal: every fold ignores lines at or below journalN, and the next tick's start prunes again.
        t.notes.push(`the budget journal could not be pruned: ${(e as Error).message}`)
      }
    }
  }

  const summary = parts.length > 0 ? parts.join(', ') : written.length > 0 ? 'sync' : ''
  return { changed: written.length > 0, logged: false, summary, written, notes: t.notes, calls: t.calls, ...(t.prompt ? { prompt: t.prompt } : {}) }
}

/*
 * The v5 files (spec v5, decided 3 to 7, 13.5). Each returns whether the file changed. Nothing calls them while v5 is off; the lanes
 * that build the behaviour call them from the server, which commits these files itself.
 */
export const writeProposal = (dir: string, p: Proposal): boolean => writeText(dir, V5_PATHS.proposal(p.id), formatProposal(p))
export const writeProposalCheck = (dir: string, c: ProposalCheck): boolean => writeJson(dir, V5_PATHS.proposalCheck(c.proposal), c)
/**
 * A JSON file written whole or not at all: a temporary file (`.tmp`, never staged) renamed over it, so a crash mid-write leaves the old
 * file and never one cut short. For the files a send depends on: acts and powers. Returns whether the content changed.
 */
function writeJsonWhole(dir: string, rel: string, value: unknown): boolean {
  const full = join(dir, rel)
  const text = `${JSON.stringify(value, null, 2)}\n`
  if (existsSync(full) && readFileSync(full, 'utf8').replace(/\r\n/g, '\n') === text) return false
  mkdirSync(dirname(full), { recursive: true })
  const tmp = `${full}.tmp`
  rmSync(tmp, { force: true })
  let done = false
  try {
    writeFileSync(tmp, text)
    renameOver(tmp, full)
    done = true
  } finally {
    if (!done) rmSync(tmp, { force: true })
  }
  return true
}

export const writeAct = (dir: string, a: Act): boolean => writeJsonWhole(dir, V5_PATHS.act(a.id), a)
export const writePowers = (dir: string, powers: Powers): boolean => writeJsonWhole(dir, V5_PATHS.powers, powers)
export const writeWays = (dir: string, map: WaysMap): boolean => writeJson(dir, V5_PATHS.ways, map)
/** `mind/reviews/<date>.md` (decided 8.3): what the 3-day review said had moved. One a day; a second the same day replaces the first. */
export const writeReviewNote = (dir: string, n: ReviewNote): boolean => writeText(dir, `${REVIEW_NOTES_DIR}/${n.date}.md`, formatReviewNote(n))
export const writeFieldNote = (dir: string, n: FieldNote): boolean => writeText(dir, V5_PATHS.fieldNote(n.id), formatFieldNote(n))
export const writeHints = (dir: string, hints: Hints): boolean => writeJson(dir, V5_PATHS.hints, hints)
export const writeSearchDay = (dir: string, day: SearchDay): boolean => writeJson(dir, V5_PATHS.searchDay(day.date), day)
export const writeAudience = (dir: string, audience: Audience): boolean => writeJson(dir, V5_PATHS.audience, audience)
