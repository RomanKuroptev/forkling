import type { z } from 'zod'
import type {
  AdapterId,
  Artifact,
  ArtifactKind,
  BudgetCall,
  BuildRequest,
  Goals,
  Intention,
  MindConfig,
  Note,
  Souvenir,
  SourceStats,
  Trail,
  MicroBehavior,
  MindState,
  NowJson,
  PlanStep,
  Place,
  SpeciesPack,
  TickCall,
  TimelineEntry,
  TinkerJob,
  SessionJob,
  ExpandJob,
  FoundJob,
  PlaceRequest,
  Visitors,
  Want,
  Wish,
  WorkMeta,
} from '@forkling/schema'
import type { BodyWorld, MoodEvent, Trigger, sleepWindow, startPlayback } from '@forkling/sim'
import type { BudgetJournal, ModelId, Money, rollLedger } from '../budget.ts'
import type { Decision } from '../decision.ts'
import type { WorkChecker } from '../builds/browser-check.ts'
import type { Sandbox } from '../builds/sandbox-run.ts'
import type { StartingPoint } from '../web/doors.ts'
import type { Fetcher, FetcherOptions } from '../web/fetch.ts'
import type { OpenWebDep } from '../web/server-web.ts'
import type { WanderState } from '../web/wander-state.ts'
import type { CallKind, LlmClient, LlmResult } from '../llm.ts'
import type { CreditGate } from '../credit.ts'
import type { ThinkKind } from '../prompts.ts'
import type { NewEntry } from '../stream.ts'
import type { VisitSource } from '../visits.ts'
import type { readWorld } from '../world.ts'
import type { IssueClient } from '../issues-types.ts'
import type { FullPageReader } from '../proposals/reader.ts'
import type { QuestState, V5Write } from '../proposals/quest-state.ts'
import type { AdapterSeam, SearchSource } from './v5-seams.ts'
import type { ActQueueSeam } from '../acts/step.ts'

export interface TickDeps {
  now: Date
  /**
   * The points probe's variants (`probe-plan-cli.ts`, 19 December 2026), never set by the tick, the server or the fast-forward:
   * the points a build session needs in hand, no meme formats offered to a plan, and search offered as on the server though the probe
   * reads no web (`searchHere`). Absent, everything is as it is.
   */
  probe?: {
    buildStartPoints?: number
    noMemeOffer?: boolean
    searchHere?: boolean
    /** The model of a decide call (Haiku in the engine). */
    decideModel?: 'claude-haiku-5-5' | 'claude-sonnet-5-5'
    /** More reasons to turn a plan down, after the plan check's own. */
    extraCheck?: (steps: readonly PlanStep[], t: Tick) => string[]
  }
  /** Null when there is no API key: the tick still runs, it just never thinks. */
  llm: LlmClient | null
  /**
   * The back-off on an empty account (Roman, 21 Nov): while it waits, no step asks the model, no failed call is written and the tick
   * log says so once a window. `llm` is then the same gate's client (`creditGuarded`). Absent (a test, the fast-forward), no back-off.
   */
  credit?: CreditGate
  pack: SpeciesPack
  behaviors: MicroBehavior[]
  /** The species `persona.md`. */
  speciesPersona: string
  /** How the web is reached: the fetcher's options (a test swaps in a fake `fetchImpl`). Without it the forkling reads nothing. */
  web?: Omit<FetcherOptions, 'paused'>
  /**
   * The open web for wander (spec v5 2.1): the server's own addresses (`web/server-web.ts`). The wander fetcher gets it only while this
   * tick's config has `v5.on`, with this tick's blocklist; `web` itself never carries it, so tinker's manuals and meme reads stay on
   * their lists (decided 15.9). Its `pauses` (hosts the fact check's reader found paused) join `mind.pausedHosts` under v5. Absent (the
   * Actions tick, v5 off at the server's start), the allowlist is the whole list.
   */
  openWeb?: OpenWebDep
  /** Work out the prompt and what it would cost, but call nothing and write nothing. */
  dryRun?: boolean
  /** The engine ref that runs this tick, written into the tick log so a replay can use the same sim. */
  engine?: string
  /** Checks a work in a browser (spec 7.3). Only the server has one, so on the Actions tick a work step rests. */
  workCheck?: WorkChecker
  /** The loop's ticks also make a thought tick when one is due (spec 2.2). The Actions tick has none. */
  thoughts?: boolean
  /** The loop's ticks write the tick log and health at most this often (ms) unless something happened. Absent means every tick. */
  logEveryMs?: number
  /** The calls made outside a tick since the last one (a visitor's note screened by the server): this tick books them in the ledger (spec 2.2, 13). Not asked in a dry run. */
  outsideCalls?: () => BudgetCall[]
  /** The loop's last push failed 3 times: health.json says `push failing` until one goes through (spec 2.2). */
  pushFailing?: boolean
  /**
   * Build sessions can run here (spec-v4 3.3): the server's sandbox self-test passed and there is a model key. Only then does Merge
   * have the `build` verb; anywhere else (the Actions tick, `sandbox: missing`) it has the nine verbs it had before. A capability,
   * like a tool, not a rule of plans.
   */
  sessions?: boolean
  /**
   * The sandbox unit, given only when its self-test passed: a dweet read on a trip is run there, and its screenshot is a picture a
   * look may see (Roman, 20 November). Absent, a dweet is text only. A dweet never runs in this process.
   */
  dweetSandbox?: Sandbox
  /**
   * The real visits counted since the last tick (issue #422): the server's counter of the viewer's polls, or the fast-forward's
   * simulated ones. Absent (the Actions tick) means nothing can be known, and the plan is shown nothing about visits.
   */
  visits?: VisitSource
  /**
   * Spec v5, each read only while `v5.on`. Issues in Merge's own repo (decided 2): the server's real client, a fake in tests and the
   * fast-forward. Absent, nothing is opened or read.
   */
  issues?: IssueClient
  /** Reads a whole page for the fact check (decided 3.4). Absent, a check waits. */
  pageReader?: FullPageReader
  /** The search call (spec v5 2.2). Absent, Merge cannot search. */
  search?: SearchSource
  /** The granted kinds of act (spec v5 4.1), by adapter id. The fake adapter is passed only by tests and fast-forward runs (decided 5.9). */
  adapters?: Readonly<Record<AdapterId, AdapterSeam>>
  /** The act queue's commit, repo address and owner (`acts/step.ts`). Only the server's loop sets it: absent, the queue never runs. */
  actQueue?: ActQueueSeam
  /** The loop's clock (ms), for work that outlives the tick (the fact check, decided 3.4.5). Absent, the tick's `now`. Never `Date.now()` in a test. */
  clock?: () => number
}

/** What a tick gives back to the loop: the result, and `now.json` as the tick left the world. */
export type TickOutcome = TickResult & { now: NowJson; places: Place[] }

export interface TickResult {
  /** Whether any file in the world changed. */
  changed: boolean
  /** Whether the tick log was written, which is every tick except a dry run. */
  logged: boolean
  /** A few words for the commit message and the job summary. */
  summary: string
  /** Files written or deleted, relative to the world root. */
  written: string[]
  /** Why things did or didn't happen: skipped calls, rejected plans. */
  notes: string[]
  calls: BudgetCall[]
  /** The prompt of the call this tick would make or made, for dry runs and logs. */
  prompt?: { model: ModelId; kind: CallKind; system: string; user: string; tokens: number; maxUsd: number }
}

type World = ReturnType<typeof readWorld>

/** A model call that meets the same guards every time: prompt size, dry run, key, budget. See `makeAsk`. */
/** Options of one call. `system` replaces Merge's own system prompt, for a checker that must not speak as Merge (the review of #545). */
export interface AskOptions {
  system?: string
  /** The second call of one step (a proposal's shorter try): its ledger line carries `again`, so a price counts the pair as one. */
  again?: true
}
export type Ask = <T>(kind: CallKind, model: ModelId, user: string, schema: z.ZodType<T>, maxTokens?: number, opts?: AskOptions) => Promise<LlmResult<T> | null>

/**
 * Everything one tick knows and changes, in one place. The steps run in the order `runTick` calls them and each reads
 * and writes this. A few fields are snapshots taken at one step and deliberately not refreshed after it.
 */
export interface Tick {
  dir: string
  deps: TickDeps
  pack: SpeciesPack
  nowMs: number
  nowIso: string
  w: World
  forkling: World['forkling']
  tz: string
  today: string
  /** The evening whose day the sleep rewrite is about (spec 9.4). */
  evening: string
  notes: string[]
  parts: string[]
  calls: BudgetCall[]
  /** Every try at calling a model, including the ones that did not happen, for the tick log. */
  attempts: TickCall[]
  /** What happened this tick, for the day's memory stream. Written by code from sim events, no model. */
  remember: NewEntry[]
  steps: TimelineEntry[]

  sleepOpts: { seed: number; timezone: string; lateNight: World['forkling']['lateNight'] }
  asleep: boolean
  window: ReturnType<typeof sleepWindow>
  budget: ReturnType<typeof rollLedger>
  /**
   * Under v5 (not in a dry run): where each paid call is appended the moment it is booked (`recordJournaled`, lane C's rule 2). Null
   * with v5 off, so every booking is exactly `recordCall`. Named `budgetJournal` because `journal` is the day's journal page.
   */
  budgetJournal: BudgetJournal | null
  /** Money Roman has added (spec v4 5.3): the guards read `effectiveCapUsd(budget, credits)`, never `budget.capUsd` alone. */
  credits: Money

  world: BodyWorld
  /** The places in the world (`places/*.json`), in id order. Empty in a world that has none yet. */
  places: Place[]
  body: ReturnType<typeof startPlayback>['state']

  interests: World['interests']
  /** Set when a write step finishes: the words are written after the step is applied. */
  pendingNote: { step: PlanStep; index: number } | null
  /** Set when a sketch step finishes: the sketch is made after the step is applied. */
  pendingWork: { step: PlanStep; index: number } | null
  /** Set when a tend step finishes: the place is changed after the step is applied. */
  pendingTend: { step: PlanStep; index: number } | null
  /** Set when a revisit step finishes: the visit is written after the step is applied. */
  pendingRevisit: { step: PlanStep; index: number } | null
  /** Set when an expand step finishes: the builders are asked for it after the step is applied (spec 2.4). */
  pendingExpand: { step: PlanStep; index: number } | null
  /** Set when a found step finishes: the request is written after the step is applied (spec 2.4, 10.3). */
  pendingFound: { step: PlanStep; index: number } | null
  /** Place requests written this tick, written to `requests/<id>.md` (spec 10.3). */
  newRequests: PlaceRequest[]
  /** Places whose file changed this tick (a tend, an expand), written to `places/<id>.json`. */
  placeUpdates: Place[]
  /** Souvenirs whose `placedIn` changed this tick, written to `souvenirs/<id>.json`. */
  souvenirUpdates: Souvenir[]
  /** What happened this tick that moves mood and energy (spec 3.2), applied by `feel`. */
  moodEvents: MoodEvent[]
  justNow: string[]

  goals: Goals
  mind: MindState
  /** Mood and energy, from -1 to 1. */
  mood: number
  energy: number
  lateNight: World['forkling']['lateNight']
  started: Intention | null

  triggers: Trigger[]
  /** Whether the step that just finished could not happen. */
  failed: boolean
  /** Taken before any step is started, and not refreshed: the decision step reuses them. */
  nextIndex: number
  moreSteps: boolean
  thinkKind: ThinkKind | null

  beliefs: World['beliefs']
  /** `mind/wants.json`, as the tick leaves it: attempts counted, a want that failed 4 times dropped (spec 9.4). */
  wants: Want[]
  /** `self/about.md` as the tick leaves it (spec 9.2). */
  about: string
  /** Set when the weekly review rewrote about.md: written to `self/about.md` and copied, with the reasons, to `self/history/<date>.md`. */
  aboutWrite: { text: string; changes: { what: string; why: string }[]; at: string } | null
  /** The notes visitors left that Roman has not hidden (spec 10.1), as the tick leaves them. */
  visitorNotes: Note[]
  /** `memory/visitors.json` as the tick leaves it (spec v4 7). */
  visitors: Visitors
  /** `mind/config.json`: which variety switches Roman has turned on (every one is off without it). */
  config: MindConfig
  /** Notes that changed this tick (found, replied, declined, kept): written to `notes/<id>.json`. */
  noteUpdates: Note[]
  /** Set when a reply step finishes: the note is answered after the step is applied (spec 10.1). */
  pendingReply: { step: PlanStep; index: number } | null
  /** Set when the weekly review made a request to Roman: written to `self/requests/<date>.md` (spec 9.5). */
  selfRequest: { date: string; body: string; kind: 'tool' | 'setting' | 'other'; title: string } | null
  /** `self/page.md` as the tick leaves it (spec 9.7). */
  page: string
  /** Set when the page changed this tick: written to `self/page.md` and kept in `self/page-history/`. */
  pageWrite: { text: string; at: string } | null
  /** The live beliefs a plan may cite. Taken before bedtime changes them. */
  beliefIds: Set<string>
  /** The cached part of the prompt, built once. */
  system: string
  /** The first prompt of the tick, for dry runs and logs. */
  prompt: TickResult['prompt']
  ask: Ask

  notebook: { path: string; text: string }[]
  /** Web trips so far today (spec 9.8). */
  trips: NonNullable<MindState['trips']>
  /** The only way the tick reads the web, or null when there is none. */
  fetcher: Fetcher | null
  /** What earlier trips left: pages read lately, souvenirs kept, trails of today. */
  wander: WanderState
  /** `mind/sources.json`. */
  sources: SourceStats
  /** Set when a wander step finishes: the trip runs after the step is applied. */
  pendingTrip: { step: PlanStep; index: number } | null
  /** Where the morning may start from, with 3 doors, shown to the morning plan. */
  startingPoints: StartingPoint[]
  newTrails: Trail[]
  newSouvenirs: Souvenir[]
  /** Works made this tick (a shelved sketch, or a scrap), written to `works/<id>/` with the tick. */
  newWorks: { meta: WorkMeta; html: string; thumb: Buffer | null }[]
  /** Works whose meta changed this tick (put away, brought back), written to `works/<id>/meta.json`. */
  workUpdates: WorkMeta[]
  /** Requests for the build worker made this tick, written to `mind/builds/<id>.json` (spec 10.2). */
  newJobs: (TinkerJob | ExpandJob | FoundJob | SessionJob)[]
  /** Wishes written or counted up this tick, written to `wishes/<id>.json` (spec 5.3). */
  wishUpdates: Wish[]
  arts: NonNullable<MindState['arts']>

  decision: Decision | null
  thought: boolean
  planPage: boolean
  journal: { date: string; text: string } | null
  summaryNext: string | null

  /** Spec v5, null while v5 is off: the quest's files as the tick leaves them. */
  quest: QuestState | null
  /** Spec v5: set when a propose step finishes; the proposal or the map is written after the step is applied. */
  pendingPropose: { step: PlanStep; index: number } | null
  /** Spec v5: files the v5 steps changed, written with the rest of the world (never in a dry run). */
  v5Writes: V5Write[]
  /** Spec v5: a reply step on `hint:<id>` that landed (decided 4.3.3), answered by `hintReplyStep`. */
  pendingHint: { step: PlanStep; index: number } | null
  /** Paths a v5 step already wrote to disk mid-tick (`writeV5Now`): `writeV5` still reports them as written. */
  v5Now?: Set<string>
}
