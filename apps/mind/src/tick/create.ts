import { kit } from '@forkling/schema/kit'
import {
  bodyWorldFor,
  eveningOf,
  isAsleepAt,
  liveBeliefs,
  localDate,
  playbackStateTime,
  grantPoints,
  DAILY_POINTS,
  sleepWindow,
  startPlayback,
} from '@forkling/sim'
import { monthOf, pruneBudgetJournal, recordJournaled, rollLedger } from '../budget.ts'
import { buildSystem } from '../prompts.ts'
import { searchHere } from './search-here.ts'
import { readWorld } from '../world.ts'
import { livePrices, reconcileMade, visibleNotes } from '@forkling/sim'
import { createFetcher } from '../web/fetch.ts'
import { laterPauses } from '../web/server-web.ts'
import { readWorks } from '../builds/works.ts'
import { readPlaces } from '../places.ts'
import { readWanderState } from '../web/wander-state.ts'
import { makeAsk } from './ask.ts'
import { readMindConfig } from './variety.ts'
import type { Tick, TickDeps } from './context.ts'
import { collect, V5_SYSTEM_BLOCKS } from './v5-seams.ts'
import { readQuest } from '../proposals/quest-state.ts'

/** The longest stretch of the body's time that one tick counts. */

/** Reads the world and replays the body to now: the starting point every step works from. */
export function createTick(dir: string, deps: TickDeps): Tick {
  const { pack, behaviors } = deps
  const nowMs = deps.now.getTime()
  const nowIso = deps.now.toISOString()
  // Whether v5 is on is read first: it decides whether this tick's paid calls go to the budget journal (lane C's rule 2).
  const mindConfig = readMindConfig(dir)
  const v5On = mindConfig.config.v5.on
  const w = readWorld(dir, (f) => monthOf(f.timezone, nowMs))
  // Lines brain/budget.json on disk already counts are dropped (a prune that did not run at the end of the last tick). It reads
  // journalN from disk, so it is safe at any time; a throw is noted and the tick goes on. Never in a dry run, which writes nothing.
  const pruneProblem = deps.dryRun ? null : tryPrune(dir)
  const { forkling } = w
  const tz = forkling.timezone
  const today = localDate(tz, nowMs)
  const remember: Tick['remember'] = []
  const parts: string[] = []

  const sleepOpts = { seed: forkling.seed, timezone: tz, lateNight: forkling.lateNight }
  const asleep = isAsleepAt(nowMs, sleepOpts)
  const window = sleepWindow(today, forkling.seed, tz, forkling.lateNight === today)
  let budget = rollLedger(w.budget, monthOf(tz, nowMs))
  // A note screened by the server since the last tick is booked here, once, so the loop is the only writer of the ledger.
  const outside = deps.dryRun ? [] : (deps.outsideCalls?.() ?? [])
  // Under v5 each paid call is appended to the budget journal the moment it is booked; with v5 off it is exactly recordCall.
  const budgetJournal = v5On && !deps.dryRun ? { dir, timezone: tz } : null
  for (const call of outside) budget = recordJournaled(budget, call, budgetJournal)
  if (asleep !== forkling.asleep) remember.push({ at: nowIso, kind: asleep ? 'sleep' : 'wake', text: asleep ? 'Went to bed.' : 'Woke up.' })

  // Where the body is now: exactly what a viewer would have seen since the last commit.
  const places = readPlaces(dir)
  // The quest board stands while `dayOne` is set (spec v5 8.2), the one condition the viewer reads too.
  const world = bodyWorldFor({ seed: forkling.seed, places, kit, questBoard: forkling.dayOne !== undefined })
  const playbackInput = { forkling, pack, behaviors, world, goals: w.goals, stateTime: playbackStateTime(forkling) }
  const playback = startPlayback(playbackInput, nowMs)
  // What the body really did on the plan step since the last write: the step's effect waits on it.
  const body = playback.state
  const mind = structuredClone(w.mindState)
  // Spec v5: hosts the fact check's page reader found paused (429 or 403) join the tick's, so wander leaves them alone and they are saved.
  const readerPauses = v5On && deps.openWeb?.pauses ? deps.openWeb.pauses() : {}
  if (Object.keys(readerPauses).length > 0) mind.pausedHosts = laterPauses(mind.pausedHosts, readerPauses)
  // The daily allowance is topped up at the first awake tick of each day: what was saved, plus the daily points (300 until the Sunday formula sets another figure), up to the most that may be held (spec v4 5.2).
  if (!asleep && mind.allowance?.day !== today) {
    const granted = grantPoints(mind.allowance?.points ?? 0, { at: nowIso, points: mind.dailyPoints?.value ?? DAILY_POINTS, source: 'daily' }, mind.grants ?? [])
    mind.allowance = { points: granted.points, day: today }
    mind.grants = granted.grants
  }

  // Spec v5: the quest's files, read only while the switch is on (decided 1.1).
  const quest = v5On ? readQuest(dir) : null
  const t: Tick = {
    dir,
    deps,
    pack,
    nowMs,
    nowIso,
    w,
    forkling,
    tz,
    today,
    evening: eveningOf(tz, forkling.seed, nowMs),
    notes: [...(mindConfig.problem ? [mindConfig.problem] : []), ...(quest?.problems ?? []), ...(pruneProblem ? [pruneProblem] : [])],
    parts,
    calls: [...outside],
    attempts: outside.map((c) => ({ kind: c.kind, model: c.model, usd: c.usd, ok: true })),
    remember,
    steps: [],

    sleepOpts,
    asleep,
    window,
    budget,
    budgetJournal,
    credits: w.credits,


    world,
    places,
    body,

    interests: w.interests,
    pendingNote: null,
    pendingWork: null,
    pendingTend: null,
    pendingRevisit: null,
    pendingExpand: null,
    pendingFound: null,
    newRequests: [],
    placeUpdates: [],
    souvenirUpdates: [],
    moodEvents: [],
    justNow: [],

    goals: structuredClone(w.goals),
    mind,
    mood: forkling.mood,
    energy: forkling.energy,
    lateNight: forkling.lateNight,
    started: null,

    triggers: [],
    failed: false,
    nextIndex: 0,
    moreSteps: false,
    thinkKind: null,

    beliefs: w.beliefs,
    wants: structuredClone(w.wants.wants),
    visitorNotes: visibleNotes(w.notes, w.notesHidden),
    visitors: structuredClone(Object.keys(w.visitors.visitors).length > 0 ? reconcileMade(w.visitors, readWorks(dir)) : w.visitors),
    config: mindConfig.config,
    noteUpdates: [],
    pendingReply: null,
    about: w.about,
    aboutWrite: null,
    selfRequest: null,
    page: w.page,
    pageWrite: null,
    beliefIds: new Set(liveBeliefs(w.beliefs).map((b) => b.id)),
    system: buildSystem({
      seed: w.seed,
      page: w.page,
      prices: livePrices(w.mindState.prices),
      tools: w.tools.tools,
      build: deps.sessions === true,
      // Spec v5: the lanes' blocks, only while the switch is on (decided 1.1).
      ...(mindConfig.config.v5.on ? { v5: { blocks: collect(V5_SYSTEM_BLOCKS, { deps, dir }) } } : {}),
      // The wander line says Merge can search only where the plan check and the wander step let it (decided 7.10, `searchHere`).
      ...(mindConfig.config.v5.on && searchHere(deps, true) ? { search: true } : {}),
    }),
    prompt: undefined,
    ask: undefined as never,

    notebook: [],
    trips: mind.trips?.date === today ? mind.trips : { date: today, reads: 0, trips: 0, looks: 0, starts: [] },
    // The open web only while this tick's config has v5 on, with this tick's blocklist; otherwise exactly the allowlist fetcher.
    fetcher: deps.web ? createFetcher({ ...deps.web, ...(deps.openWeb && v5On ? { open: { selfAddresses: deps.openWeb.selfAddresses, blocklist: mindConfig.config.blocklist } } : {}), paused: mind.pausedHosts }) : null,
    wander: readWanderState(dir, today),
    sources: w.sources,
    pendingTrip: null,
    // Under v5 there are none (Roman, 19 December 2026): Merge chooses where a trip starts. Points kept before the switch are not read.
    startingPoints: !v5On && mind.points?.date === today ? mind.points.list : [],
    newTrails: [],
    newSouvenirs: [],
    newWorks: [],
    newJobs: [],
    wishUpdates: [],
    workUpdates: [],
    arts: mind.arts?.date === today ? mind.arts : { date: today, count: 0 },

    decision: null,
    thought: false,
    planPage: false,
    journal: null,
    summaryNext: null,

    quest: quest?.quest ?? null,
    pendingPropose: null,
    v5Writes: [],
    pendingHint: null,
  }
  t.ask = makeAsk(t)
  return t
}

/** The prune at the tick's start (lane C's rule 2): a throw is noted, never fatal. */
function tryPrune(dir: string): string | null {
  try {
    pruneBudgetJournal(dir)
    return null
  } catch (e) {
    return `the budget journal could not be pruned: ${(e as Error).message}`
  }
}
