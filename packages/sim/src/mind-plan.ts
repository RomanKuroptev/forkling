/**
 * The mind verbs (ten in v4, and propose in v5) and the validation of a plan made of them (spec 2.4 and 2.6). Pure. Code checks a plan and gives
 * its reasons back to the next decide call; it never chooses a step.
 */
import { HINT_LIMITS, MAX_FIELD_NOTES_PER_WEEK, parseHintTarget, PROPOSAL_LIMITS, PROPOSE_WAYS, type ProposalState } from '@forkling/schema'
import { planCost, stepCost, type PricedStep, type Prices } from './allowance.ts'
import { tiredLimits, type MoodState } from './mood.ts'
import { sameWork, writesOnTopic, type WrittenPage } from './topic-cluster.ts'

export const MIND_VERBS = ['wander', 'tend', 'revisit', 'expand', 'found', 'tinker', 'write', 'reply', 'rest', 'build', 'propose'] as const
export type MindVerb = (typeof MIND_VERBS)[number]

/**
 * Minutes a step may take. The decide call chooses within the range and code clamps. Expand takes no range in the spec,
 * only "starts a 3 h construction"; 20 to 40 minutes to issue the request is an assumption, the same as found's.
 */
export const VERB_MINUTES: Record<Exclude<MindVerb, 'build'>, readonly [number, number]> = {
  wander: [20, 40],
  tend: [20, 60],
  revisit: [15, 30],
  expand: [20, 40],
  found: [20, 40],
  tinker: [60, 120],
  write: [20, 45],
  reply: [10, 10],
  rest: [30, 90],
  // Spec v5 3.3.2.
  propose: [30, 60],
}

/**
 * A build step has no minute range (spec-v4 3.2): the plan holds while its session runs, and the steps after it start when it ends.
 * Its minutes are the most it can hold the plan, the session's wall-clock stop; the step closes as soon as the session does.
 */
export const BUILD_HOLD_MINUTES = 90
/** A build step needs this many points in hand to start (spec-v4 3.3). */
export const BUILD_START_POINTS = 300
/** At most this many projects are building at once (spec-v4 3.1, a storage rail). */
export const MAX_PROJECTS_BUILDING = 3

export function clampMinutes(verb: MindVerb, minutes: number): number {
  if (verb === 'build') return BUILD_HOLD_MINUTES
  const [lo, hi] = VERB_MINUTES[verb]
  if (!Number.isFinite(minutes)) return lo
  return Math.min(hi, Math.max(lo, Math.round(minutes)))
}

/** One step of a plan: a verb with a target, a reason in Merge's words, and the want it serves. */
export interface MindStep extends PricedStep {
  verb: MindVerb
  /** A topic, a place id, a name, an idea, a note id or nothing, by verb. */
  target: string | null
  /** One sentence, up to 140 characters. */
  reason: string
  minutes: number
  /** The want this step serves. Care steps (tend, revisit, expand) serve their place instead. */
  wantId?: string | null
  /** Spec v5 6.2: what the step is, in up to 60 characters. */
  plain?: string
  /** Decided 8.2: the proposal the step serves. */
  proposal?: string
  /** Decided 4.2: a write step that is a field note; its target is the quest event it starts from. */
  kind?: 'fieldnote'
  /** Decided 7.10: a wander's search string. The target stays the question in Merge's words. */
  query?: string
}

/**
 * What the propose checks need (spec v5 3, decided 3.2, 3.3, 4.1). Present only when v5 is on: without it `propose` is not one of the
 * verbs, and a plan is checked exactly as in v4.
 */
export interface ProposalsContext {
  /** Every proposal Merge has, by id and title. `answeredAt` is when it became `later` (by label or by the 7 days without one). */
  known: readonly { id: string; title: string; state: ProposalState; answeredAt: string | null; romanCommented: boolean }[]
  /** The map of ways is missing or older than the latest trial end (decided 4.1.2): a new proposal waits for it. */
  mapDue: boolean
  /** New or revised proposals started today (one a day). */
  proposedToday: number
  /** Map revisions started today (one a day, its own slot). */
  mapToday: number
}

/** What the field note checks need (decided 4.2). Present only when v5 is on. */
export interface FieldNotesContext {
  /** Field notes published in the last 7 days. */
  publishedThisWeek: number
  /** A field note is being written or checked. */
  inWork: boolean
  /** The quest events a note may start from: proposal ids, and `ways` once the map exists. */
  from: ReadonlySet<string>
}

/** What the hint checks need (decided 4.3). Present only when v5 is on. Targets are `hint:<id>`. */
export interface HintsContext {
  /** Hints passed on and not yet answered. */
  waiting: ReadonlySet<string>
  /** Hints that have waited `HINT_LIMITS.dueHours` (72) hours or more: the plan must answer each. */
  overdue: ReadonlySet<string>
}

/**
 * The variety switches Roman has turned on (spec 12.3, `mind/config.json`). A rule is on when its field is here. Both only refuse a
 * step, with a reason Merge can read, and never choose one.
 */
export interface VarietyContext {
  /** No more than `limit` writes on one subject in `days` days. `pages` are the pages written, newest last. */
  sameTopicWrites?: { limit: number; days: number; pages: readonly WrittenPage[] }
  /** No tinker on the same work more than `limit` times in a row. `recent` are the targets of the latest tinkers, oldest first. */
  sameWorkTinker?: { limit: number; recent: readonly string[] }
}

/**
 * Today's starting points (front-page links and doors), when they are known: at least one trip a day starts from one of them, not
 * from a topic Merge chose (Roman, 16 November: five days of trips all began as its own interests typed in as titles).
 */
export interface StartingPointsContext {
  /** Whether a wander target is one of today's starting points (an address). */
  isPoint(target: string): boolean
  /** Whether a trip today has already started from one. */
  takenToday: boolean
}

/** Merge's projects, for a build step's target (spec-v4 3.2). */
export interface ProjectsContext {
  building: readonly { id: string; name: string }[]
  /** Done and abandoned. */
  ended: readonly { id: string; name: string }[]
}

export interface MindPlanContext {
  /** Points a build session needs in hand to start: `BUILD_START_POINTS` when absent. Only the points probe sets it (19 December 2026). */
  buildStartPoints?: number
  /** When the first step starts, and when it is bed time. */
  startMs: number
  bedMs: number
  mood: MoodState
  pointsInHand: number
  /** Place ids that exist. */
  places: ReadonlySet<string>
  /** Places that have had no care for 7 or more days. */
  revisitable: ReadonlySet<string>
  /** Places that may be expanded: not closed and not under construction (spec v4 2.2, the rails only). */
  expandable: ReadonlySet<string>
  /** Places that have earned the lower price of an expand (spec v4 2.2). */
  expandEarned?: ReadonlySet<string>
  /** Place ids and work ids (and project ids): a write aimed at one of them is a caption, priced apart from a page (spec v4 5.1). */
  captionTargets?: ReadonlySet<string>
  /** Whether the rails of a found hold: no founded place under construction, room in the world (spec v4 2.3). */
  canFound: boolean
  /** Visitor notes found and not yet answered. */
  notes: ReadonlySet<string>
  wants: readonly { id: string }[]
  /** The prices in force (the weekly reset); the starting prices when absent. */
  prices?: Prices
  /** Whether Merge has a long goal: a step may then name it as want "long". */
  longGoal?: boolean
  /** The latest steps from before this plan, oldest first. */
  recent: readonly { verb: string }[]
  used: { repliesToday: number; foundThisWeek: number }
  lastExpandedPlace: string | null
  variety?: VarietyContext
  points?: StartingPointsContext
  /** Found notes that have waited 3 hours or more for their reply step: the plan must make room for each (spec 16: answered the same day). */
  overdueNotes?: ReadonlySet<string>
  /** Merge's projects; none when absent. */
  projects?: ProjectsContext
  /** Spending is ahead of the month's pace (spec 13), which holds build steps. */
  paceAhead?: boolean
  /** Build sessions can run here (spec-v4 3.3: the sandbox is ready). Without it Merge has the nine verbs, and `build` is not one of them. */
  buildAvailable?: boolean
  /** Steps code took out of the plan before this check (a wander from a used starting point). They still count toward the plan's 3 to 8, so code's own edit never makes a plan too short. */
  removedSteps?: number
  /** Spec v5: proposals. Absent while v5 is off, and then `propose` is not a verb. */
  proposals?: ProposalsContext
  /** Spec v5: field notes. Absent while v5 is off, and then a write cannot be a field note. */
  fieldnotes?: FieldNotesContext
  /** Spec v5: Roman's hints. Absent while v5 is off, and then a reply cannot answer one. */
  hints?: HintsContext
  /** Decided 7.10: search can run here. Without it a wander may not carry a query. */
  searchAvailable?: boolean
}

export type MindPlanResult = { ok: true; steps: MindStep[] } | { ok: false; reasons: string[] }

const MIN_STEPS = 3
const MAX_STEPS = 8
const MAX_REASON = 140
/** A step may name a want but never has to (audit 17 Nov). While there are fewer wants than this, the reflection runs on the cold-start threshold. */
export const COLD_START_WANTS = 3
/** The id a step uses to point at the long goal. */
export const LONG_GOAL_WANT = 'long'
/** The words every same-topic rejection starts with, so the mind can tell that rule from the others. */
export const SAME_TOPIC_REASON = 'you have written about this'
const NO_NEW_STEP_BEFORE_BED_MS = 45 * 60_000
/** The starting-point rule is not asked in the last hours of the day: a trip needs time. */
const STARTING_POINT_MIN_LEFT_MS = 3 * 3_600_000
/** A reply takes 10 minutes and nothing starts in the last 45 before bed, so the reply rule is not asked in the last hour. */
const REPLY_MIN_LEFT_MS = 3_600_000
const MAX_REPLIES_PER_DAY = 5
const MAX_PLAIN = 60
const MAX_PROPOSAL_TITLE = 60
const DAY_MS = 86_400_000
const NUMBER_WORDS: Record<number, string> = { 9: 'nine', 10: 'ten', 11: 'eleven' }
const RUNNING: readonly ProposalState[] = ['trial', 'review', 'kept']
const CLOSED: readonly ProposalState[] = ['no', 'failed', 'dropped', 'ended']

/** Whether a propose step on `target` ends a trial: the target is one of Merge's proposals whose trial runs (decided 3.2.10). Such a step costs nothing (decided 17.47). */
export function endsTrial(p: { known: readonly { id: string; title: string; state: ProposalState }[] } | undefined, target: string): boolean {
  const known = p?.known.find((k) => k.id === target || k.title.toLowerCase() === target.toLowerCase())
  return known !== undefined && RUNNING.includes(known.state)
}

/** The verbs this plan may use: `build` where sessions can run, `propose` where v5 is on. */
export function verbsAvailable(c: Pick<MindPlanContext, 'buildAvailable' | 'proposals'>): MindVerb[] {
  return MIND_VERBS.filter((v) => (v !== 'build' || c.buildAvailable === true) && (v !== 'propose' || c.proposals !== undefined))
}
export const MAX_FOUND_PER_WEEK = 1
const BUILD_VERBS = new Set<MindVerb>(['expand', 'found', 'tinker', 'build'])
const isVerb = (v: unknown): v is MindVerb => (MIND_VERBS as readonly unknown[]).includes(v)

export function validateMindPlan(input: readonly MindStep[], c: MindPlanContext): MindPlanResult {
  const reasons: string[] = []
  /** A step with what decides its price: an expand on a place that earned it, a write aimed at a place or a work (spec v4 2.2, 5.1), a propose aimed at the map. */
  const priced = <T extends PricedStep & { kind?: 'fieldnote' }>(s: T, target: string | null): T => {
    if (s.verb === 'expand' && target && c.expandEarned?.has(target)) return { ...s, earned: true }
    if (s.verb === 'write' && s.kind === 'fieldnote') return { ...s, fieldnote: true }
    if (s.verb === 'propose' && target === PROPOSE_WAYS) return { ...s, map: true }
    if (s.verb === 'propose' && target && endsTrial(c.proposals, target)) return { ...s, endsTrial: true }
    if (s.verb === 'write' && target && c.captionTargets?.has(target)) return { ...s, caption: true }
    return s
  }
  const steps = input.map((s) => (isVerb(s.verb) ? { ...s, minutes: clampMinutes(s.verb, s.minutes) } : s))

  const asked = steps.length + (c.removedSteps ?? 0)
  if (steps.length < 1 || asked < MIN_STEPS || asked > MAX_STEPS) reasons.push(`a plan has ${MIN_STEPS} to ${MAX_STEPS} steps, and this one has ${asked}`)
  const limits = tiredLimits(c.mood)
  if (limits.maxSteps !== null && steps.length > limits.maxSteps) reasons.push(`you are tired (energy ${c.mood.energy}): a plan has at most ${limits.maxSteps} steps today`)

  const wantIds = new Set(c.wants.map((w) => w.id))
  if (c.longGoal) wantIds.add(LONG_GOAL_WANT)
  let replies = c.used.repliesToday
  let found = c.used.foundThisWeek
  let lastExpanded = c.lastExpandedPlace
  let startMs = c.startMs
  const verbs = c.recent.map((r) => r.verb)
  // Pages and tinkers the plan itself adds count against the later steps of the same plan.
  const plannedPages: WrittenPage[] = []
  const plannedTinkers: string[] = []
  const projects = c.projects ?? { building: [], ended: [] }
  const matches = (list: readonly { id: string; name: string }[], target: string) => list.find((p) => p.id === target.toLowerCase() || p.name.toLowerCase() === target.toLowerCase())
  let building = projects.building.length
  let spent = 0
  let proposedToday = c.proposals?.proposedToday ?? 0
  let mapToday = c.proposals?.mapToday ?? 0
  let notesThisWeek = c.fieldnotes?.publishedThisWeek ?? 0
  let noteInWork = c.fieldnotes?.inWork ?? false

  steps.forEach((s, i) => {
    const n = `step ${i + 1}`
    const here: string[] = []
    const at = startMs
    startMs += (isVerb(s.verb) ? s.minutes : 0) * 60_000
    verbs.push(s.verb)

    const verbsHere = verbsAvailable(c)
    if (!isVerb(s.verb) || (s.verb === 'propose' && !c.proposals)) {
      reasons.push(`${n}: "${String(s.verb)}" is not one of the ${NUMBER_WORDS[verbsHere.length] ?? verbsHere.length} verbs (${verbsHere.join(', ')})`)
      return
    }
    if (s.verb === 'build' && !c.buildAvailable) {
      reasons.push(`${n}: build is not available yet: build sessions cannot run here`)
      return
    }
    const verb = s.verb
    const target = s.target?.trim() || null

    if (verbs.length >= 3 && verbs.slice(-3).every((v) => v === verb)) here.push(`${n}: "${verb}" three times in a row`)

    const reason = s.reason.trim()
    if (!reason) here.push(`${n}: it has no reason`)
    else if (reason.length > MAX_REASON) here.push(`${n}: the reason is over ${MAX_REASON} characters (${reason.length})`)

    if (s.wantId != null && !wantIds.has(s.wantId)) here.push(`${n}: want "${s.wantId}" does not exist`)
    if (s.plain !== undefined && s.plain.trim().length > MAX_PLAIN) here.push(`${n}: the plain line is over ${MAX_PLAIN} characters (${s.plain.trim().length})`)
    if (s.proposal !== undefined) {
      if (!c.proposals) here.push(`${n}: there are no proposals here`)
      else if (!c.proposals.known.some((p) => p.id === s.proposal)) here.push(`${n}: there is no proposal "${s.proposal}"`)
    }
    if (s.kind === 'fieldnote' && verb !== 'write') here.push(`${n}: only a write step can be a field note`)
    if (s.query !== undefined && verb !== 'wander') here.push(`${n}: only a wander can carry a search`)
    else if (s.query !== undefined && !c.searchAvailable) here.push(`${n}: search is not available here`)

    if (at > c.bedMs - NO_NEW_STEP_BEFORE_BED_MS) {
      const minutes = Math.round((c.bedMs - at) / 60_000)
      here.push(minutes >= 0 ? `${n}: it would start ${minutes} minutes before bed, and nothing starts in the last 45` : `${n}: it would start after bed time`)
    }

    const handBefore = c.pointsInHand - spent
    spent += stepCost(priced(s, target), c.prices)
    if (BUILD_VERBS.has(verb) && !limits.allowBuilds) {
      here.push(`${n}: you are too tired for ${verb} today`)
      reasons.push(...here)
      return
    }

    switch (verb) {
      case 'wander':
        if (!target) here.push(`${n}: wander needs a topic, a feed item or a souvenir to start from`)
        break
      case 'tend':
        if (!target) here.push(`${n}: tend needs a place`)
        else if (!c.places.has(target)) here.push(`${n}: there is no place "${target}"`)
        break
      case 'revisit':
        if (!target) here.push(`${n}: revisit needs a place`)
        else if (!c.places.has(target)) here.push(`${n}: there is no place "${target}"`)
        else if (!c.revisitable.has(target)) here.push(`${n}: "${target}" has not gone 7 days without care`)
        break
      case 'expand':
        if (!target) here.push(`${n}: expand needs a place`)
        else if (!c.places.has(target)) here.push(`${n}: there is no place "${target}"`)
        else if (!c.expandable.has(target)) here.push(`${n}: "${target}" is closed or still under construction, so it cannot be expanded`)
        else if (lastExpanded === target) here.push(`${n}: expand on "${target}" twice in a row`)
        if (target) lastExpanded = target
        break
      case 'found':
        if (!target || target.length < 3 || target.length > 40) here.push(`${n}: the name of a new place must be 3 to 40 characters`)
        if (!c.canFound) here.push(`${n}: a place you founded is still being built, or the world is full`)
        else if (found >= MAX_FOUND_PER_WEEK) here.push(`${n}: found is ${MAX_FOUND_PER_WEEK} a week`)
        found++
        break
      case 'tinker':
        if (!target) here.push(`${n}: tinker needs an idea`)
        else if (c.variety?.sameWorkTinker) {
          const { limit, recent } = c.variety.sameWorkTinker
          const last = [...recent, ...plannedTinkers].slice(-limit)
          if (last.length >= limit && last.every((r) => sameWork(r, target))) here.push(`${n}: you have made the same work ${limit} times in a row ("${last.at(-1)!.slice(0, 50)}"): make or change something else this time`)
          plannedTinkers.push(target)
        }
        break
      case 'write':
        if (s.kind === 'fieldnote') {
          if (!c.fieldnotes) here.push(`${n}: a field note is not available here`)
          else if (!target) here.push(`${n}: a field note names the quest event it starts from (a proposal or "${PROPOSE_WAYS}")`)
          else if (!c.fieldnotes.from.has(target)) here.push(`${n}: a field note starts from a proposal you have or from "${PROPOSE_WAYS}", and "${target}" is neither`)
          else if (noteInWork) here.push(`${n}: one field note is in work at a time`)
          else if (notesThisWeek >= MAX_FIELD_NOTES_PER_WEEK) here.push(`${n}: at most ${MAX_FIELD_NOTES_PER_WEEK} field notes are published in 7 days`)
          noteInWork = true
          notesThisWeek++
        } else if (!target) here.push(`${n}: write needs a place or a subject`)
        else if (c.variety?.sameTopicWrites) {
          const { limit, days, pages } = c.variety.sameTopicWrites
          const hits = writesOnTopic({ target, reason: s.reason }, [...pages, ...plannedPages], { nowMs: c.startMs, days })
          if (hits.length >= limit) {
            const titles = hits.slice(-3).map((h) => `"${h.title.slice(0, 40)}"`).join(', ')
            here.push(`${n}: ${SAME_TOPIC_REASON} ${hits.length} times in the last ${days} days (${titles}): write about something else, or make or read something instead`)
          }
          plannedPages.push({ at: new Date(at).toISOString(), title: target, target, text: s.reason })
        }
        break
      case 'reply':
        if (target && parseHintTarget(target) !== null) {
          // A hint's answer (decided 4.3): not one of the 5 replies a day.
          if (!c.hints || !c.hints.waiting.has(target)) here.push(`${n}: there is no waiting hint "${target}"`)
          break
        }
        if (!target) here.push(`${n}: reply needs a note`)
        else if (!c.notes.has(target)) here.push(`${n}: there is no waiting note "${target}"`)
        replies++
        if (replies > MAX_REPLIES_PER_DAY) here.push(`${n}: at most ${MAX_REPLIES_PER_DAY} replies a day`)
        break
      case 'rest':
        if (target) here.push(`${n}: rest takes no target`)
        break
      case 'propose': {
        const p = c.proposals!
        if (!target) {
          here.push(`${n}: propose needs a new title, the id of a proposal, or "${PROPOSE_WAYS}" for the map`)
          break
        }
        if (target === PROPOSE_WAYS) {
          if (mapToday >= 1) here.push(`${n}: the map of ways is revised at most once a day`)
          mapToday++
          break
        }
        const known = p.known.find((k) => k.id === target || k.title.toLowerCase() === target.toLowerCase())
        let usesSlot = true
        if (!known) {
          if (target.length < 3 || target.length > MAX_PROPOSAL_TITLE) here.push(`${n}: the title of a new proposal must be 3 to ${MAX_PROPOSAL_TITLE} characters`)
          const waiting = p.known.find((k) => k.state === 'waiting')
          if (waiting) here.push(`${n}: "${waiting.title}" is waiting for Roman, and one proposal waits at a time`)
          if (p.mapDue) here.push(`${n}: the map of ways is due first: revise it with propose on "${PROPOSE_WAYS}"`)
        } else if (RUNNING.includes(known.state)) {
          // Ending its own trial, with the step's reason (decided 3.2.10). It does not use the day's slot.
          usesSlot = false
        } else if (CLOSED.includes(known.state)) {
          here.push(`${n}: "${known.title}" is ${known.state}, and it is closed`)
        } else if (known.state === 'checking') {
          here.push(`${n}: "${known.title}" is being checked`)
        } else if (known.state === 'waiting' && !known.romanCommented) {
          here.push(`${n}: "${known.title}" is waiting for Roman, and it may be revised only after he comments`)
        } else if (known.state === 'later') {
          const since = known.answeredAt ? Date.parse(known.answeredAt) : NaN
          const days = PROPOSAL_LIMITS.resendDays
          if (!Number.isFinite(since) || at - since < days * DAY_MS) here.push(`${n}: "${known.title}" may be sent again ${days} days after Roman's later`)
        }
        if (usesSlot) {
          if (proposedToday >= 1) here.push(`${n}: one new or revised proposal a day`)
          proposedToday++
        }
        break
      }
      case 'build': {
        if (!target) {
          here.push(`${n}: build needs the name of a new project or the id of one you are building`)
          break
        }
        const ended = matches(projects.ended, target)
        if (ended && !matches(projects.building, target)) here.push(`${n}: "${ended.name}" is no longer building; give a new project a name of its own`)
        else if (!matches(projects.building, target)) {
          if (target.length < 3 || target.length > 40) here.push(`${n}: the name of a new project must be 3 to 40 characters`)
          else if (building >= MAX_PROJECTS_BUILDING) here.push(`${n}: ${MAX_PROJECTS_BUILDING} projects are building, and ${MAX_PROJECTS_BUILDING} is the most at once: finish or drop one first`)
          building++
        }
        if (c.paceAhead) here.push(`${n}: spending is ahead of the month's pace, so building waits`)
        const startPoints = c.buildStartPoints ?? BUILD_START_POINTS
        if (handBefore < startPoints) here.push(`${n}: a build session needs ${startPoints} points in hand to start, and you would have ${Math.max(0, handBefore)}`)
        break
      }
    }
    reasons.push(...here)
  })

  if (c.points && !c.points.takenToday && c.bedMs - c.startMs >= STARTING_POINT_MIN_LEFT_MS) {
    const wanders = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.verb === 'wander')
    if (!wanders.some(({ s }) => c.points!.isPoint(s.target?.trim() ?? ''))) {
      const ask = 'today no trip has started from one of the starting points (listed above, with the doors), and at least one a day does: start a wander from one of them, by its address, not from a topic you chose'
      reasons.push(wanders.length > 0 ? `step ${wanders[0]!.i + 1}: ${ask}` : `the plan has no wander, and ${ask}`)
    }
  }

  if (c.overdueNotes && c.overdueNotes.size > 0 && c.bedMs - c.startMs >= REPLY_MIN_LEFT_MS) {
    const answered = new Set(steps.filter((s) => s.verb === 'reply').map((s) => s.target?.trim() ?? ''))
    for (const id of c.overdueNotes) {
      if (c.notes.has(id) && !answered.has(id)) reasons.push(`the note "${id}" has waited 3 hours or more for an answer: add a reply step for it (you may reply, decline it with a reason, or keep it)`)
    }
  }

  if (c.hints && c.hints.overdue.size > 0 && c.bedMs - c.startMs >= REPLY_MIN_LEFT_MS) {
    const answered = new Set(steps.filter((s) => s.verb === 'reply').map((s) => s.target?.trim() ?? ''))
    for (const id of c.hints.overdue) {
      if (c.hints.waiting.has(id) && !answered.has(id)) reasons.push(`Roman's hint "${id}" has waited ${HINT_LIMITS.dueHours} hours or more for your answer: add a reply step for it`)
    }
  }

  const valid = steps.filter((s): s is MindStep => isVerb(s.verb))
  const cost = planCost(valid.map((s) => priced(s, s.target?.trim() ?? null)), c.prices)
  if (cost > c.pointsInHand) reasons.push(`the plan costs ${cost} points and you have ${c.pointsInHand} in hand`)

  return reasons.length > 0 ? { ok: false, reasons } : { ok: true, steps: valid }
}
