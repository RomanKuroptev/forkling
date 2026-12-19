import { PROPOSE_WAYS, SessionJob, sessionJobId, type PlanStep } from '@forkling/schema'
import { readWorks } from '../builds/works.ts'
import { MIND_VERBS, daysSinceCare, endsTrial, foundsInWeek, livePrices, overdueNotes, stepCost, validateMindPlan, type MindPlanContext, type MindStep, type MindVerb, type Trigger } from '@forkling/sim'
import { clampText, planStepFrom, type LlmStep, type LlmStepV5 } from '../decision.ts'
import type { ThinkKind } from '../prompts.ts'
import type { Tick } from './context.ts'
import { searchHere } from './search-here.ts'
import { dropRepeatedStarts, startKey } from '../web/rails.ts'
import { expandablePlaces } from './expand.ts'
import { foundGate } from './found.ts'
import { intentionSeed } from './util.ts'
import { readWrittenPages, varietyFor } from './variety.ts'
import { findProject, readProjects } from '../builds/projects.ts'
import { pendingJobs } from '../build-worker.ts'
import { rememberJobWant } from './wants.ts'
import { paceAhead } from '../budget.ts'
import { readSearchDay } from '../world.ts'
import { fieldNotesContext, hintsContext, proposalsContext } from '../proposals/state.ts'
import { hintSpent } from '../proposals/hints.ts'
import { forProposal } from '../proposals/trials.ts'

const MAX_RECENT = 20

/** Home and the Workshop are the two places Merge starts with. They become place files in W5. */
export const STARTING_PLACES = ['home', 'workshop'] as const

export function thinkKindFor(triggers: readonly Trigger[]): ThinkKind {
  if (triggers.some((t) => t.kind === 'newDay')) return 'morning'
  return 'decide'
}

const mindStepOf = (s: PlanStep): MindStep => ({
  verb: s.verb as MindVerb,
  target: s.targetId ?? null,
  reason: s.reason,
  minutes: s.minutes,
  wantId: s.wantId ?? null,
  ...(s.deep ? { deep: true } : {}),
  ...(s.size ? { size: s.size } : {}),
  ...(s.plain ? { plain: s.plain } : {}),
  ...(s.proposal ? { proposal: s.proposal } : {}),
  ...(s.kind ? { kind: s.kind } : {}),
  ...(s.query ? { query: s.query } : {}),
})

/** The ids of the places the plan may name: the place files, or Home and the Workshop in a world that has none yet. */
/** The ids a write may be a caption for (spec v4 6): every place and every work, those made in this tick included. Project ids join with step 4. */
export const captionTargets = (t: Pick<Tick, 'places' | 'dir' | 'newWorks'>): Set<string> =>
  new Set([...placeIds(t), ...readWorks(t.dir).map((w) => w.id), ...t.newWorks.map((w) => w.meta.id)])

export const placeIds = (t: Pick<Tick, 'places'>): string[] => (t.places.length > 0 ? t.places.map((p) => p.id) : [...STARTING_PLACES])

/** The variety switches that are on, or nothing. The pages are read only when a switch needs them. */
function withVariety(t: Tick): { variety?: MindPlanContext['variety'] } {
  const variety = varietyFor(t.config, (days) => readWrittenPages(t.dir, t.today, days), t.mind.recent)
  return variety ? { variety } : {}
}

/**
 * Today's starting points, when there are any: the plan must have a trip that starts from one unless one already has (`trips.starts`
 * holds the key of every start today). With none known (a world with no web, or the front pages down) there is nothing to ask for.
 */
function withPoints(t: Tick): { points?: NonNullable<MindPlanContext['points']> } {
  if (t.startingPoints.length === 0) return {}
  const keys = new Set(t.startingPoints.map((p) => startKey(p.url)))
  return { points: { isPoint: (target) => keys.has(startKey(target)), takenToday: (t.trips.date === t.today ? t.trips.starts : []).some((k) => keys.has(k)) } }
}

/** What the plan check needs to know that is not in the plan: the day, the mood, the points in hand, what exists. */
/** Its projects, for a build step's target: the ones building, and the ones done or abandoned. */
function projectsContext(dir: string): NonNullable<MindPlanContext['projects']> {
  const { projects } = readProjects(dir)
  const brief = (p: { id: string; name: string }) => ({ id: p.id, name: p.name })
  return { building: projects.filter((p) => p.status === 'building').map(brief), ended: projects.filter((p) => p.status !== 'building').map(brief) }
}

export function planContext(t: Tick): MindPlanContext {
  return {
    startMs: t.nowMs,
    bedMs: t.window.bedMs,
    mood: { mood: t.mood, energy: t.energy },
    pointsInHand: t.mind.allowance?.points ?? 0,
    places: new Set(placeIds(t)),
    // Revisiting a place not cared for in 7 days; growth is the conditions of spec 2.5; founding arrives with requests (W6, slice 6) and notes with W7 (slice 9).
    revisitable: new Set(t.places.filter((p) => p.state.closed === null && daysSinceCare({ lastCareAt: p.state.lastCareAt, founded: p.founded }, t.nowMs) >= 7).map((p) => p.id)),
    expandable: new Set(expandablePlaces(t).map((e) => e.id)),
    expandEarned: new Set(expandablePlaces(t).filter((e) => e.earned.earned).map((e) => e.id)),
    captionTargets: captionTargets(t),
    canFound: foundGate(t).check.ok,
    notes: new Set(t.visitorNotes.filter((n) => n.status === 'found').map((n) => n.id)),
    wants: t.wants,
    prices: livePrices(t.mind.prices),
    longGoal: t.goals.long != null,
    recent: t.mind.recent,
    used: { repliesToday: t.mind.replies?.date === t.today ? t.mind.replies.count : 0, foundThisWeek: foundsInWeek(t.mind.founds ?? [], t.nowMs) },
    lastExpandedPlace: t.mind.lastExpandedPlace ?? null,
    ...withVariety(t),
    ...withPoints(t),
    overdueNotes: new Set(overdueNotes(t.visitorNotes, t.nowMs)),
    projects: projectsContext(t.dir),
    buildAvailable: t.deps.sessions === true,
    ...(t.deps.probe?.buildStartPoints !== undefined ? { buildStartPoints: t.deps.probe.buildStartPoints } : {}),
    paceAhead: paceAhead(t.budget, t.today, t.credits),
    ...v5Context(t),
  }
}

/** Searches a day (decided 7.9). */
const SEARCHES_A_DAY = 20

/**
 * Spec v5, only while the switch is on: what the plan check needs about proposals, field notes, hints and search. Absent while it is
 * off, and the plan check is then exactly the v4 one.
 */
function v5Context(t: Tick): Pick<MindPlanContext, 'proposals' | 'fieldnotes' | 'hints' | 'searchAvailable'> {
  if (!t.quest) return {}
  const { proposals, ways, fieldNotes, hints } = t.quest
  let searchesToday = 0
  try {
    searchesToday = readSearchDay(t.dir, t.today)?.searches.length ?? 0
  } catch {
    // A search day that does not fit counts as full: no search until tomorrow.
    searchesToday = SEARCHES_A_DAY
  }
  return {
    proposals: proposalsContext({ proposals, ways, recent: t.mind.recent, tz: t.tz, today: t.today }),
    fieldnotes: fieldNotesContext({ notes: fieldNotes, proposals, ways, nowMs: t.nowMs }),
    hints: hintsContext(hints, t.nowMs, (id) => hintSpent(t, id)),
    searchAvailable: searchHere(t.deps, t.config.v5.on) && searchesToday < SEARCHES_A_DAY,
  }
}

/**
 * The plan as plan steps, checked by the rules of spec 2.6. A wander that starts where a trip already started today is taken
 * out first (the trip-start rail, spec 12.2) and the rest stands, so the check sees the plan as it will run. The steps come
 * back with their minutes clamped to the verb's range.
 */
export function checkPlan(t: Tick, plan: (LlmStep | LlmStepV5)[]) {
  const steps = plan.map((s) => planStepFrom(s, { oneLine: t.config.v5.on }))
  const made = steps.filter((s): s is PlanStep => s !== null)
  if (made.length !== steps.length) return { usable: made, droppedStarts: [] as string[], check: { ok: false, reasons: ['a step was missing its verb or its reason'] } as const }
  const rail = dropRepeatedStarts(made, t.trips.date === t.today ? t.trips.starts : [])
  const usable = rail.steps
  const checked = validateMindPlan(usable.map(mindStepOf), { ...planContext(t), removedSteps: rail.dropped.length })
  // The points probe's own rules (`TickDeps.probe`); never set by the tick or the server.
  const extra = t.deps.probe?.extraCheck?.(usable, t) ?? []
  const check = extra.length === 0 ? checked : { ok: false as const, reasons: [...(checked.ok ? [] : checked.reasons), ...extra] }
  if (!check.ok) return { usable, droppedStarts: rail.dropped, check }
  return { usable: usable.map((s, i) => ({ ...s, minutes: check.steps[i]!.minutes })), droppedStarts: rail.dropped, check }
}

/** Why a build step on `target` cannot start now, or null: its project is no longer building, or a session on it is still out. */
function buildBlocked(t: Tick, target: string): string | null {
  const { projects } = readProjects(t.dir)
  const project = findProject(projects, target)
  if (project && project.status !== 'building') return `it is ${project.status}`
  const same = (other: string) => {
    if (project) return findProject([project], other) !== null
    return other.trim().toLowerCase() === target.trim().toLowerCase()
  }
  const out = [...pendingJobs(t.dir), ...t.newJobs].some((j) => j.kind === 'session' && SessionJob.safeParse(j).success && same(SessionJob.parse(j).target))
  return out ? 'a session on it is already running' : null
}

/** Begins step `index` of today's plan: a focus window for the body, and an intention that says why. */
export function startStep(t: Tick, index: number, reason?: string): void {
  const step = t.goals.today?.steps[index]
  if (!step) return
  t.goals.now = { index, startedAt: t.nowIso, until: new Date(t.nowMs + step.minutes * 60_000).toISOString() }
  const started = {
    // The body shows a mind verb as one of its own actions (the pack's `mindPoses`).
    type: t.pack.mindPoses[step.verb] ?? step.verb,
    // What a mind verb is aimed at (a topic, a place, an idea) is the step's, not a thing the body walks to.
    ...(step.targetId && !MIND_VERBS.includes(step.verb as MindVerb) ? { targetId: step.targetId } : {}),
    startedAt: t.nowIso,
    seed: intentionSeed(t.forkling.seed, t.nowMs),
    reason: clampText(reason?.trim() || step.reason, 200),
    goalRef: `today:${index}`,
    // Spec v5: the step's plain line, for the front page (decided 8.2). Only a v5 plan has one.
    ...(step.plain ? { plain: step.plain } : {}),
  }
  t.started = started
  // A step spends its points when it starts, so the next plan is made with what is left.
  if ((MIND_VERBS as readonly string[]).includes(step.verb) && t.mind.allowance) {
    const cost = stepCost({ verb: step.verb as MindVerb, ...(step.size ? { size: step.size } : {}), ...(step.deep ? { deep: true } : {}), ...(step.verb === 'write' && step.kind === 'fieldnote' ? { fieldnote: true } : {}), ...(step.verb === 'write' && step.targetId && captionTargets(t).has(step.targetId) ? { caption: true } : {}), ...(step.verb === 'expand' && expandablePlaces(t).some((e) => e.id === step.targetId && e.earned.earned) ? { earned: true } : {}), ...(step.verb === 'propose' && step.targetId?.trim() === PROPOSE_WAYS ? { map: true } : {}), ...(step.verb === 'propose' && step.targetId && endsTrial(t.quest ? { known: t.quest.proposals } : undefined, step.targetId.trim()) ? { endsTrial: true } : {}) }, livePrices(t.mind.prices))
    t.mind.allowance = { ...t.mind.allowance, points: Math.max(0, t.mind.allowance.points - cost) }
  }
  // A build step asks the worker for a session (spec-v4 3.3) and holds the plan until its result arrives (`settleJobs`).
  // A plan checked while the project was building can reach its build step after an earlier session finished it, or while one
  // on it is still running (the R2 fast-forward): then no session is asked for, the step says why and ends at once.
  const blocked = step.verb === 'build' && step.targetId ? buildBlocked(t, step.targetId) : null
  if (blocked) {
    t.notes.push(`build ${step.targetId}: ${blocked}`)
    const text = `My build of ${clampText(step.targetId!, 60)} could not start (${blocked}), so I rested instead.`
    t.remember.push({ at: t.nowIso, kind: 'event', text, verb: 'build' })
    t.justNow.push(text)
    t.goals.now = { ...t.goals.now, until: t.nowIso }
  } else if (step.verb === 'build' && step.targetId) {
    t.newJobs.push(SessionJob.parse({ id: sessionJobId(t.nowIso), kind: 'session', requestedAt: t.nowIso, target: clampText(step.targetId, 60), reason: clampText(step.reason, 200), pointsInHand: t.mind.allowance?.points ?? 0 }))
    rememberJobWant(t, sessionJobId(t.nowIso), step.wantId)
  }
  t.mind.recent = [...t.mind.recent, { verb: step.verb, ...(step.targetId ? { targetId: step.targetId } : {}), at: t.nowIso }].slice(-MAX_RECENT)
  const goalRef = `today:${index}`
  const heldBeliefs = step.because && step.because.length > 0 ? { beliefRefs: step.because } : {}
  const targetName = step.targetId ?? ''
  t.remember.push({
    at: t.nowIso,
    kind: 'step',
    // A step that serves a proposal says so, so a trial's steps can be counted at its review (spec v5 3.5). Only a v5 step has one.
    text: `Started ${step.verb}${targetName ? ` (${targetName})` : ''}: ${started.reason}${step.proposal ? ` ${forProposal(step.proposal)}` : ''}`,
    verb: step.verb,
    goalRef,
    ...heldBeliefs,
    ...(step.proposal ? { proposal: step.proposal } : {}),
  })
  t.steps.push({ at: t.nowIso, verb: step.verb, ...(step.targetId ? { targetId: step.targetId } : {}), reason: started.reason, goalRef, ...heldBeliefs })
  t.parts.push(`step ${index + 1}/${t.goals.today!.steps.length}: ${step.verb}`)
}
